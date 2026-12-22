import { z } from "zod"

import { blueskyPostRef, loadBlueskyPost } from "./bluesky"
import type { ModelExamples } from "./examples"
import type { HnPost } from "./hn-posts"

/** Reads X posts without a key; X closed its own embed data on Dec 18, 2026. */
const POST_DATA = "https://api.fxtwitter.com/2/status"
const OEMBED = "https://publish.x.com/oembed"
const X_TIMEOUT_MS = 10_000
const STATUS_URL = /^https:\/\/x\.com\/[A-Za-z0-9_]{1,15}\/status\/(\d{5,25})$/

const sizeSchema = { width: z.number().positive(), height: z.number().positive() }
const altSchema = z.string().trim().nullish()

const mediaSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("photo"), url: z.url(), altText: altSchema, ...sizeSchema }),
  z.object({
    type: z.enum(["video", "gif"]),
    thumbnail_url: z.url(),
    duration: z.number().nonnegative().nullish(),
    formats: z.array(
      z.object({ container: z.string().optional(), url: z.url(), bitrate: z.number().optional() }),
    ),
    altText: altSchema,
    ...sizeSchema,
  }),
])

type VideoFormats = Extract<z.infer<typeof mediaSchema>, { type: "video" | "gif" }>["formats"]

/** The sharpest mp4 X offers: the video only plays in the viewer, which shows it full size. */
function videoUrl(formats: VideoFormats) {
  const [sharpest] = formats
    .filter((format) => format.container === "mp4")
    .toSorted((left, right) => (right.bitrate ?? 0) - (left.bitrate ?? 0))
  return sharpest?.url ?? null
}

const postSchema = z.object({
  type: z.literal("status"),
  id: z.string(),
  text: z.string(),
  created_timestamp: z.number().int(),
  likes: z.number().int().nonnegative(),
  author: z.object({ name: z.string(), screen_name: z.string(), avatar_url: z.url() }),
  media: z.object({ all: z.array(mediaSchema).default([]) }).nullish(),
})

const answerSchema = z.object({
  status: postSchema.extend({ quote: postSchema.nullish().catch(null) }),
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

type Media = XPostBody["media"][number]

function readMedia(media: z.infer<typeof mediaSchema>): Media {
  const { width, height } = media
  const alt = media.altText || null
  if (media.type === "photo") {
    const previewUrl = media.url.replace(/\?.*$/, "")
    return { kind: "photo", previewUrl, width, height, alt, videoUrl: null, durationMs: null }
  }
  return {
    kind: media.type,
    previewUrl: media.thumbnail_url,
    width,
    height,
    alt,
    videoUrl: videoUrl(media.formats),
    durationMs: media.duration ? Math.round(media.duration * 1000) : null,
  }
}

function readPost(post: z.infer<typeof postSchema>): XPostBody {
  const handle = post.author.screen_name

  return {
    id: post.id,
    url: `https://x.com/${handle}/status/${post.id}`,
    author: {
      name: post.author.name,
      handle,
      avatarUrl: post.author.avatar_url.replace("_200x200.", "_bigger."),
    },
    text: post.text.trim(),
    postedAt: new Date(post.created_timestamp * 1000).toISOString(),
    likes: post.likes,
    media: (post.media?.all ?? []).map(readMedia),
  }
}

export function parsePost(raw: unknown): XPost {
  const { status } = answerSchema.parse(raw)
  return {
    source: "x",
    ...readPost(status),
    quote: status.quote ? readPost(status.quote) : null,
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

/** Whether X itself refuses to embed the post, as it does one deleted, private or withheld. */
async function goneFromX(id: string) {
  const link = encodeURIComponent(`https://x.com/i/status/${id}`)
  const response = await fetch(`${OEMBED}?url=${link}`, {
    signal: AbortSignal.timeout(X_TIMEOUT_MS),
  })
  return response.status === 403 || response.status === 404
}

export async function loadPost(id: string): Promise<XPost> {
  const response = await fetch(`${POST_DATA}/${id}`, { signal: AbortSignal.timeout(X_TIMEOUT_MS) })
  if (response.ok) return parsePost(await response.json())
  // FxTwitter also answers 404 for the odd post that is still up, so X has the last word.
  const missing = response.status === 401 || response.status === 404
  if (missing && (await goneFromX(id))) throw new PostGoneError(`X post ${id}`)
  throw new Error(`FxTwitter returned ${response.status}`)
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
