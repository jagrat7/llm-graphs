import { z } from "zod"

import { fetchOk } from "../providers/utils"
import type { XPost, XPostBody } from "./x-posts"

/** Bluesky's public AppView: it reads posts without auth, but answers search only on this host. */
const THREAD_URL = "https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread"
const POSTS_URL = "https://public.api.bsky.app/xrpc/app.bsky.feed.getPosts"
/** The most posts getPosts answers at once. */
export const POSTS_AT_ONCE = 25
const RESOLVE_URL = "https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle"
const SEARCH_URL = "https://api.bsky.app/xrpc/app.bsky.feed.searchPosts"

const POST_LINK =
  /^(?:https?:\/\/)?(?:www\.)?bsky\.app\/profile\/([A-Za-z0-9.:_-]{3,253})\/post\/([a-z2-7]{13})(?:[/?#]|$)/

/** The longest side of the resize Bluesky serves as a post's thumbnail. */
export const THUMBNAIL_SIDE = 1000
const THUMBNAIL = "https://cdn.bsky.app/img/feed_thumbnail/"

export type BlueskyPostRef = { actor: string; rkey: string }

/** The author (handle or DID) and record key in a bsky.app post link, or null. */
export function blueskyPostRef(input: string): BlueskyPostRef | null {
  const match = POST_LINK.exec(input.trim())
  return match ? { actor: match[1].toLowerCase(), rkey: match[2] } : null
}

export const blueskyLink = ({ actor, rkey }: BlueskyPostRef) =>
  `https://bsky.app/profile/${actor}/post/${rkey}`

export const isBlueskyThumbnail = (url: string) => url.startsWith(THUMBNAIL)

const aspectSchema = z.object({ width: z.number().positive(), height: z.number().positive() })
const SQUARE = { width: THUMBNAIL_SIDE, height: THUMBNAIL_SIDE }

const imageSchema = z.object({
  thumb: z.url(),
  alt: z.string().default(""),
  aspectRatio: aspectSchema.optional(),
})
const galleryImageSchema = z.object({
  thumbnail: z.url(),
  alt: z.string().default(""),
  aspectRatio: aspectSchema.optional(),
})
const videoSchema = z.object({
  playlist: z.url(),
  thumbnail: z.url(),
  alt: z.string().default(""),
  aspectRatio: aspectSchema.optional(),
  presentation: z.string().optional(),
})

type Media = XPostBody["media"][number]

function photo(url: string, alt: string, size = SQUARE): Media {
  return {
    kind: "photo",
    previewUrl: url,
    ...size,
    alt: alt.trim() || null,
    videoUrl: null,
    durationMs: null,
  }
}

function video({
  playlist,
  thumbnail,
  alt,
  aspectRatio,
  presentation,
}: z.infer<typeof videoSchema>) {
  return {
    ...photo(thumbnail, alt, aspectRatio),
    kind: presentation === "gif" ? "gif" : "video",
    videoUrl: playlist,
  } satisfies Media
}

const mediaSchema = z.discriminatedUnion("$type", [
  z.object({ $type: z.literal("app.bsky.embed.images#view"), images: z.array(imageSchema) }),
  z.object({ $type: z.literal("app.bsky.embed.gallery#view"), items: z.array(z.unknown()) }),
  videoSchema.extend({ $type: z.literal("app.bsky.embed.video#view") }),
])

/** The photos and videos in a media embed; link cards and anything newer read as none. */
function readMedia(raw: unknown): Array<Media> {
  const parsed = mediaSchema.safeParse(raw)
  if (!parsed.success) return []
  const embed = parsed.data
  if (embed.$type === "app.bsky.embed.images#view") {
    return embed.images.map((image) => photo(image.thumb, image.alt, image.aspectRatio))
  }
  if (embed.$type === "app.bsky.embed.video#view") return [video(embed)]
  return embed.items.flatMap((item) => {
    const clip = videoSchema.safeParse(item)
    if (clip.success) return [video(clip.data)]
    const image = galleryImageSchema.safeParse(item)
    return image.success
      ? [photo(image.data.thumbnail, image.data.alt, image.data.aspectRatio)]
      : []
  })
}

const authorSchema = z.object({
  did: z.string(),
  handle: z.string(),
  displayName: z.string().optional(),
  avatar: z.url().optional(),
})
const recordSchema = z.object({ text: z.string().default(""), createdAt: z.string() })
const quotedSchema = z.object({
  $type: z.literal("app.bsky.embed.record#viewRecord"),
  uri: z.string(),
  author: authorSchema,
  value: recordSchema,
  indexedAt: z.string(),
  likeCount: z.number().int().nonnegative().default(0),
  embeds: z.array(z.unknown()).default([]),
})
const postSchema = z.object({
  uri: z.string(),
  author: authorSchema,
  record: recordSchema,
  indexedAt: z.string(),
  likeCount: z.number().int().nonnegative().default(0),
  embed: z.unknown().optional(),
})

const quoteEmbedSchema = z.discriminatedUnion("$type", [
  z.object({ $type: z.literal("app.bsky.embed.record#view"), record: z.unknown() }),
  z.object({
    $type: z.literal("app.bsky.embed.recordWithMedia#view"),
    record: z.object({ record: z.unknown() }),
    media: z.unknown(),
  }),
])

function readBody(
  { uri, author, record, indexedAt, likeCount }: z.infer<typeof postSchema>,
  media: Array<Media>,
): XPostBody {
  const rkey = uri.split("/").at(-1) ?? ""
  const created = Date.parse(record.createdAt)

  return {
    id: rkey,
    // The DID, unlike the handle, stays the same when the author changes handle.
    url: blueskyLink({ actor: author.did, rkey }),
    author: {
      name: author.displayName?.trim() || author.handle,
      handle: author.handle,
      avatarUrl: author.avatar?.replace("/img/avatar/", "/img/avatar_thumbnail/") ?? "",
    },
    text: record.text.trim(),
    postedAt: Number.isNaN(created) ? indexedAt : new Date(created).toISOString(),
    likes: likeCount,
    media,
  }
}

/** A post's own media, and the record it quotes if any. */
function readEmbed(raw: unknown) {
  const embed = quoteEmbedSchema.safeParse(raw)
  if (!embed.success) return { media: readMedia(raw), quoted: undefined }
  if (embed.data.$type === "app.bsky.embed.record#view") {
    return { media: [], quoted: embed.data.record }
  }
  return { media: readMedia(embed.data.media), quoted: embed.data.record.record }
}

/** A post view from Bluesky's AppView, with the post it quotes when that's a readable post. */
export function readBlueskyPost(raw: unknown): XPost {
  const view = postSchema.parse(raw)
  const { media, quoted } = readEmbed(view.embed)
  const quote = quotedSchema.safeParse(quoted)
  return {
    source: "bluesky",
    ...readBody(view, media),
    quote: quote.success
      ? readBody({ ...quote.data, record: quote.data.value }, readEmbed(quote.data.embeds[0]).media)
      : null,
  }
}

const threadSchema = z.object({
  thread: z.object({ $type: z.literal("app.bsky.feed.defs#threadViewPost"), post: z.unknown() }),
})

async function playlistText(url: string) {
  return (await fetchOk("Bluesky video", url, { timeoutMs: 5_000 })).text()
}

/** A video view leaves out its length, so it's summed from the first stream's segments. */
export async function playlistDurationMs(playlist: string) {
  const streams = (await playlistText(playlist)).split("\n")
  const stream = streams.map((line) => line.trim()).find((line) => line && !line.startsWith("#"))
  if (!stream) return null
  const segments = await playlistText(new URL(stream, playlist).href)
  const seconds = [...segments.matchAll(/^#EXTINF:([\d.]+)/gm)].reduce(
    (sum, [, length]) => sum + Number(length),
    0,
  )
  return seconds > 0 ? Math.round(seconds * 1000) : null
}

export async function withDurations(body: XPostBody): Promise<XPostBody> {
  const media = await Promise.all(
    body.media.map(async (item) =>
      item.videoUrl
        ? { ...item, durationMs: await playlistDurationMs(item.videoUrl).catch(() => null) }
        : item,
    ),
  )
  return { ...body, media }
}

/** getPostThread, unlike getPosts, takes a link's handle as well as a DID. */
export async function loadBlueskyPost({ actor, rkey }: BlueskyPostRef): Promise<XPost> {
  const uri = `at://${actor}/app.bsky.feed.post/${rkey}`
  const response = await fetchOk(
    "Bluesky",
    `${THREAD_URL}?uri=${encodeURIComponent(uri)}&depth=0&parentHeight=0`,
    { timeoutMs: 10_000 },
  )
  const { quote, ...post } = readBlueskyPost(threadSchema.parse(await response.json()).thread.post)
  const [body, quoted] = await Promise.all([
    withDurations(post),
    quote ? withDurations(quote) : null,
  ])
  return { source: "bluesky", ...body, quote: quoted }
}

const postsSchema = z.object({ posts: z.array(z.unknown()) })
const postUriSchema = z.object({ uri: z.string() })
const POST_URI = /^at:\/\/([^/]+)\/app\.bsky\.feed\.post\/([^/]+)$/

/**
 * The posts at these refs, which must name their authors by DID, read in one request without
 * video lengths. A post Bluesky leaves out of the answer no longer exists or can't be seen. A post
 * in the answer this build can't read is in `unreadable`; `unidentified` counts those it couldn't
 * even tell apart, which leaves every post missing from the answer in doubt.
 */
export async function loadBlueskyPosts(refs: ReadonlyArray<BlueskyPostRef>) {
  if (refs.length > POSTS_AT_ONCE) throw new Error(`getPosts takes at most ${POSTS_AT_ONCE} posts`)
  const params = new URLSearchParams(
    refs.map(({ actor, rkey }) => ["uris", `at://${actor}/app.bsky.feed.post/${rkey}`]),
  )
  const response = await fetchOk("Bluesky", `${POSTS_URL}?${params}`, { timeoutMs: 15_000 })
  const found = new Map<string, XPost>()
  const unreadable = new Set<string>()
  let unidentified = 0
  for (const raw of postsSchema.parse(await response.json()).posts) {
    try {
      const post = readBlueskyPost(raw)
      found.set(post.url, post)
    } catch {
      const [, actor, rkey] = POST_URI.exec(postUriSchema.safeParse(raw).data?.uri ?? "") ?? []
      if (actor && rkey) unreadable.add(blueskyLink({ actor, rkey }))
      else unidentified++
    }
  }
  return { found, unreadable, unidentified }
}

const resolvedSchema = z.object({ did: z.string() })

/** The DID a Bluesky handle points at, or null when it points nowhere. */
export async function resolveBlueskyHandle(handle: string) {
  try {
    const response = await fetchOk(
      "Bluesky handle",
      `${RESOLVE_URL}?handle=${encodeURIComponent(handle)}`,
      { timeoutMs: 5_000 },
    )
    return resolvedSchema.parse(await response.json()).did
  } catch {
    return null
  }
}

const searchSchema = z.object({ posts: z.array(z.unknown()) })

/** Bluesky's top posts for `query` since `since`, skipping any it can't read. */
export async function searchBluesky(query: string, since: string): Promise<Array<XPost>> {
  const params = new URLSearchParams({ q: query, sort: "top", limit: "100", since })
  const response = await fetchOk("Bluesky search", `${SEARCH_URL}?${params}`, {
    timeoutMs: 15_000,
  })
  return searchSchema.parse(await response.json()).posts.flatMap((raw) => {
    try {
      return [readBlueskyPost(raw)]
    } catch {
      return []
    }
  })
}
