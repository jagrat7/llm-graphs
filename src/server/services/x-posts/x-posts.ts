import { z } from "zod"

import type { SourceDefinition } from "../providers"

import { fetchOk } from "../providers/utils"
import { blueskyPostRef, loadBlueskyPost } from "./bluesky"
import { discoveredExamples } from "./discovery"
import type { ExamplePost, ModelExamples } from "./examples"
import { hnItemId, loadHnPost, type HnPost } from "./hn-posts"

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

const MAX_720P_BITRATE = 2_500_000

function videoUrl(variants: VideoVariants = []) {
  const files = variants
    .filter((variant) => variant.content_type === "video/mp4")
    .toSorted((left, right) => (right.bitrate ?? 0) - (left.bitrate ?? 0))
  const fitting = files.find((variant) => (variant.bitrate ?? 0) <= MAX_720P_BITRATE)

  return (fitting ?? files.at(-1))?.url ?? null
}

const postSchema = z.object({
  id_str: z.string(),
  text: z.string(),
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

export type XPostsPayload = {
  groups: Array<Omit<ModelExamples, "posts"> & { posts: Array<string> }>
  posts: Array<XPost | HnPost>
  dropped: Array<{ url: string; reason: string }>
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

export async function loadPost(id: string): Promise<XPost> {
  const response = await fetchOk("X", `${EMBED_DATA}?id=${id}&token=${embedToken(id)}&lang=en`, {
    timeoutMs: 10_000,
  })
  return parseEmbed(await response.json())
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

async function fetchHnPost(url: string, alt: string): Promise<HnPost> {
  const { cover, ...story } = await loadHnPost(url)
  if (!cover) throw new Error(`${story.site} has no preview image`)
  return { ...story, cover: { ...cover, alt: cover.alt ?? alt } }
}

async function fetchPost({ url, alt }: ExamplePost): Promise<XPost | HnPost> {
  if (hnItemId(url)) return fetchHnPost(url, alt)
  const post = await loadLinkedPost(url)
  if (post.media.length > 0 || !post.quote) return withCoverAlt(post, alt)
  return { ...post, quote: withCoverAlt(post.quote, alt) }
}

export async function fetchExamples(
  examples: ReadonlyArray<ModelExamples>,
): Promise<XPostsPayload> {
  const requested = [
    ...new Map(
      examples.flatMap((example) => example.posts).map((post) => [post.url, post]),
    ).values(),
  ]
  const results = await Promise.allSettled(requested.map(fetchPost))
  const byUrl = new Map<string, XPost | HnPost>()
  const dropped: XPostsPayload["dropped"] = []
  results.forEach((result, index) => {
    const { url } = requested[index]
    if (result.status === "fulfilled") byUrl.set(url, result.value)
    else dropped.push({ url, reason: String(result.reason) })
  })
  if (requested.length > 0 && byUrl.size === 0) {
    throw new Error("None of the example posts loaded")
  }

  return {
    groups: examples.map((example) => ({
      ...example,
      posts: example.posts.flatMap((post) => byUrl.get(post.url)?.id ?? []),
    })),
    posts: [...byUrl.values()],
    dropped,
  }
}

export const xPostsSource: SourceDefinition<XPostsPayload> = {
  name: "xPosts",
  /**
   * v4 holds Bluesky posts too, which builds before it would draw with broken images; v5 holds
   * Hacker News posts, which builds before it can't draw at all.
   */
  cacheKey: "llm-scores:x-posts:v5",
  refreshWindowMs: 6 * 60 * 60 * 1000,
  fetchPayload: async () => fetchExamples(await discoveredExamples()),
  validatePayload(payload, previous) {
    const loaded = payload.posts.length
    const requested = loaded + payload.dropped.length
    if (previous && loaded < previous.posts.length && loaded * 2 < requested)
      throw new Error(`Loaded only ${payload.posts.length} of ${requested} example posts`)
  },
}
