import { z } from "zod"

import type { ExampleMedia } from "#/packages/contracts"

import { blueskyPostRef, loadBlueskyPost } from "./bluesky"
import type { ModelExamples } from "./examples"
import type { HnPost } from "./hn-posts"

const EMBED_DATA = "https://cdn.syndication.twimg.com/tweet-result"
const STATUS_URL = /^https:\/\/x\.com\/[A-Za-z0-9_]{1,15}\/status\/(\d{5,25})$/

const mediaSchema = z.object({
  type: z.enum(["photo", "video", "animated_gif"]),
  media_url_https: z.url(),
  original_info: z.object({ width: z.number().positive(), height: z.number().positive() }),
  ext_alt_text: z.string().trim().min(1).nullish(),
  video_info: z
    .object({
      duration_millis: z.number().nonnegative().optional(),
      variants: z.array(
        z.object({ content_type: z.string(), url: z.url(), bitrate: z.number().optional() }),
      ),
    })
    .optional(),
})

type VideoVariants = NonNullable<z.infer<typeof mediaSchema>["video_info"]>["variants"]

/** The sharpest mp4 X offers: the video only plays in the viewer, which shows it full size. */
function videoUrl(variants: VideoVariants = []) {
  const [sharpest] = variants
    .filter((variant) => variant.content_type === "video/mp4")
    .toSorted((left, right) => (right.bitrate ?? 0) - (left.bitrate ?? 0))
  return sharpest?.url ?? null
}

const postSchema = z.object({
  id_str: z.string(),
  text: z.string(),
  truncated: z.boolean().optional(),
  display_text_range: z.tuple([z.number().int(), z.number().int()]),
  created_at: z.iso.datetime(),
  favorite_count: z.number().int().nonnegative(),
  user: z.object({
    name: z.string(),
    screen_name: z.string(),
    profile_image_url_https: z.url(),
  }),
  mediaDetails: z.array(mediaSchema).default([]),
})

const embedSchema = postSchema.extend({
  quoted_tweet: postSchema.optional().catch(undefined),
})

export type XPostBody = {
  id: string
  url: string
  author: { name: string; handle: string; avatarUrl: string }
  text: string
  truncated?: boolean
  postedAt: string
  likes: number
  media: Array<{
    kind: "photo" | "video" | "gif"
    previewUrl: string
    width: number
    height: number
    alt: string | null
    videoUrl: string | null
    durationMs: number | null
  }>
}

export type XPost = XPostBody & {
  /** The site it's on; both share this shape. */
  source: "x" | "bluesky"
  /** Absent from posts stored before quotes were read, until the next refresh. */
  quote?: XPostBody | null
}

/** A model no board lists yet, registered so its posts can be kept. */
export type UnlistedModel = {
  id: string
  name: string
  vendor: string | null
  makes: ExampleMedia | null
  releaseDate: string | null
}

export type XPostsPayload = {
  groups: Array<Omit<ModelExamples, "posts"> & { posts: Array<string> }>
  posts: Array<XPost | HnPost>
  dropped: Array<{ url: string; reason: string }>
  /** Absent from copies saved before models could be registered, which had none. */
  unlisted?: Array<UnlistedModel>
}

export function postId(url: string) {
  const id = STATUS_URL.exec(url)?.[1]
  if (!id) throw new Error(`Not an X post link: ${url}`)
  return id
}

/** The token X's own embed script sends with an embed data request. */
export function embedToken(id: string) {
  return ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, "")
}

function readPost(embed: z.infer<typeof postSchema>): XPostBody {
  const [start, end] = embed.display_text_range
  const handle = embed.user.screen_name

  return {
    id: embed.id_str,
    url: `https://x.com/${handle}/status/${embed.id_str}`,
    author: {
      name: embed.user.name,
      handle,
      avatarUrl: embed.user.profile_image_url_https.replace("_normal.", "_bigger."),
    },
    ...(embed.truncated ? { truncated: true } : {}),
    text: Array.from(embed.text).slice(start, end).join("").trim(),
    postedAt: embed.created_at,
    likes: embed.favorite_count,
    media: embed.mediaDetails.map((media) => ({
      kind: media.type === "animated_gif" ? "gif" : media.type,
      previewUrl: media.media_url_https,
      width: media.original_info.width,
      height: media.original_info.height,
      alt: media.ext_alt_text ?? null,
      videoUrl: videoUrl(media.video_info?.variants),
      durationMs: media.video_info?.duration_millis ?? null,
    })),
  }
}

export function parseEmbed(raw: unknown): XPost {
  const embed = embedSchema.parse(raw)
  return {
    source: "x",
    ...readPost(embed),
    quote: embed.quoted_tweet ? readPost(embed.quoted_tweet) : null,
  }
}

/** The media a post leads with: its own, or the post it quotes when it has none. */
export function leadMedia(post: XPost) {
  return post.media.length > 0 ? post.media : (post.quote?.media ?? [])
}

/** The site says the post no longer exists: deleted, withheld, or its account gone. */
export class PostGoneError extends Error {
  constructor(url: string) {
    super(`${url} no longer exists`)
    this.name = "PostGoneError"
  }
}

const tombstoneSchema = z.object({ __typename: z.literal("TweetTombstone") })

const isEmptyObject = (value: unknown) =>
  typeof value === "object" &&
  value != null &&
  !Array.isArray(value) &&
  Object.keys(value).length === 0

export async function loadPost(id: string): Promise<XPost> {
  const response = await fetch(`${EMBED_DATA}?id=${id}&token=${embedToken(id)}&lang=en`, {
    signal: AbortSignal.timeout(10_000),
  })
  if (response.status === 404) throw new PostGoneError(`X post ${id}`)
  if (!response.ok) throw new Error(`X returned ${response.status}`)
  const raw: unknown = await response.json()
  // X answers a deleted post with a tombstone, or with nothing at all.
  if (isEmptyObject(raw) || tombstoneSchema.safeParse(raw).success) {
    throw new PostGoneError(`X post ${id}`)
  }
  return parseEmbed(raw)
}

/** Loads a post from its link on X or Bluesky. */
export async function loadLinkedPost(url: string): Promise<XPost> {
  const bluesky = blueskyPostRef(url)
  return bluesky ? loadBlueskyPost(bluesky) : loadPost(postId(url))
}

function withCoverAlt<T extends XPostBody>(post: T, alt: string): T {
  const [cover, ...rest] = post.media
  return cover ? { ...post, media: [{ ...cover, alt: cover.alt ?? alt }, ...rest] } : post
}

/** The post with `alt` describing the media it leads with, when its site gives no description. */
export function withLeadAlt(post: XPost, alt: string): XPost {
  if (post.media.length > 0 || !post.quote) return withCoverAlt(post, alt)
  return { ...post, quote: withCoverAlt(post.quote, alt) }
}
