import type { ModelExamples } from "./examples"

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

export type HnCover = { url: string; width: number; height: number; alt: string | null }

/** A Hacker News story and the site it links to, which is what the poster made. */
export type HnStory = {
  source: "hn"
  /** `hn:` and the item id, so it can't meet an X post's id. */
  id: string
  /** The discussion. */
  url: string
  site: string
  title: string
  text: string
  author: string
  postedAt: string
  points: number
  comments: number
  /** The site's own preview image, or null when it has none this server could read. */
  cover: HnCover | null
}

/** A story the page shows: like an X post without media, one without a preview image isn't. */
export type HnPost = HnStory & { cover: HnCover }

/** A post as the page draws it. */
export type PostContent = XPost | HnPost
export type Source = PostContent["source"]

export type XPostsPayload = {
  groups: Array<Omit<ModelExamples, "posts"> & { posts: Array<string> }>
  posts: Array<PostContent>
  dropped: Array<{ url: string; reason: string }>
}

/** The site says the post no longer exists: deleted, withheld, or its account gone. */
export class PostGoneError extends Error {
  constructor(url: string) {
    super(`${url} no longer exists`)
    this.name = "PostGoneError"
  }
}

/** What its site counts it by: likes on X and Bluesky, points on Hacker News. */
export const scoreOf = (post: XPost | HnStory) => (post.source === "hn" ? post.points : post.likes)

/** The media a post leads with: its own, or the post it quotes when it has none. */
export function leadMedia(post: XPost) {
  return post.media.length > 0 ? post.media : (post.quote?.media ?? [])
}

/** What a post says, when that's all it has to show. */
export const wordsOnly = (post: XPost | HnStory) =>
  post.source === "hn" || leadMedia(post).length > 0 ? null : post.text

function withCoverAlt<T extends XPostBody>(post: T, alt: string): T {
  const [cover, ...rest] = post.media
  return cover ? { ...post, media: [{ ...cover, alt: cover.alt ?? alt }, ...rest] } : post
}

/** The post with `alt` describing the media it leads with, when its site gives no description. */
export function withLeadAlt(post: XPost, alt: string): XPost {
  if (post.media.length > 0 || !post.quote) return withCoverAlt(post, alt)
  return { ...post, quote: withCoverAlt(post.quote, alt) }
}
