import { z } from "zod"

import { env } from "#/env"
import { DAILY_SEARCHES, DAY_MS, SEARCH_GAP_MS, X_AT_ONCE } from "#/packages/contracts"

import { fetchOk } from "../providers/utils"
import { PostGoneError, withLeadAlt, type XPost, type XPostBody } from "./post"
import type { Entry, Release } from "./releases"
import { socialCandidate, type Lead, type Outcome, type Site, type Stored } from "./site"
import { messageOf } from "./steps"

/** Reads X posts without a key; X closed its own embed data on Dec 18, 2026. */
const POST_DATA = "https://api.fxtwitter.com/2/status"
const OEMBED = "https://publish.x.com/oembed"
const X_TIMEOUT_MS = 10_000
const FIRECRAWL_URL = "https://api.firecrawl.dev/v2/search"
const POST_ID = /^\d{5,25}$/
const POST_LINK =
  /^(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/\w{1,15}\/status\/(\d{5,25})(?!\d)/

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

/** Whether X itself refuses to embed the post, as it does one deleted, private or withheld. */
async function goneFromX(id: string) {
  const link = encodeURIComponent(`https://x.com/i/status/${id}`)
  const response = await fetch(`${OEMBED}?url=${link}`, {
    signal: AbortSignal.timeout(X_TIMEOUT_MS),
  })
  return response.status === 403 || response.status === 404
}

async function loadPost(id: string): Promise<XPost> {
  const response = await fetch(`${POST_DATA}/${id}`, { signal: AbortSignal.timeout(X_TIMEOUT_MS) })
  if (response.ok) return parsePost(await response.json())
  // FxTwitter also answers 404 for the odd post that is still up, so X has the last word.
  const missing = response.status === 401 || response.status === 404
  if (missing && (await goneFromX(id))) throw new PostGoneError(`X post ${id}`)
  throw new Error(`FxTwitter returned ${response.status}`)
}

/** The JPEG or PNG resizes X serves an image at, each with the longest side it fits in. */
function sizes(previewUrl: string): ReadonlyArray<readonly [string, number]> {
  if (!previewUrl.startsWith("https://pbs.twimg.com/")) return [[previewUrl, Infinity]]
  return [
    [`${previewUrl}?name=small`, 680],
    [`${previewUrl}?name=medium`, 1200],
    [`${previewUrl}?name=large`, 2048],
  ]
}

function lead(input: string): Lead | null {
  const id = POST_ID.test(input) ? input : POST_LINK.exec(input)?.[1]
  if (!id) return null
  return {
    id,
    source: "x",
    url: `https://x.com/i/status/${id}`,
    async load() {
      const post = await loadPost(id)
      return socialCandidate(post, {
        called: "An X",
        sizes,
        authorKey: post.author.handle.toLowerCase(),
        authorHandle: null,
        copy: async (alt) => withLeadAlt(post, alt),
      })
    },
  }
}

/** What posts showing each kind of output say. Several take turns, one a day. */
const WORDINGS: Record<NonNullable<Entry["makes"]> | "text", ReadonlyArray<string>> = {
  text: [
    "(game OR three.js OR html OR animation OR demo)",
    '("one-shot" OR "built with" OR "made with" OR "wrote")',
  ],
  image: ['(prompt OR "made with" OR generated)'],
  video: ['(prompt OR "made with" OR generated)'],
  "text-to-speech": ["(voice OR narration OR listen)"],
  "speech-to-speech": ['("voice mode" OR conversation OR demo)'],
  "speech-to-text": ["(transcript OR transcribed OR captions)"],
}

/**
 * By the name's words in any order, and by exact name. Loose words find more posts of a writing
 * model and next to none of one that makes media, so those go by name first. Asking for "Astra 6.3"
 * as well kept no more posts.
 */
function queries({ says, model }: Release, now: number) {
  const wordings = WORDINGS[model.makes ?? "text"]
  const wording = wordings[Math.floor(now / DAY_MS) % wordings.length]
  const asked = [says, `"${says}"`].map((name) => `${name} ${wording}`)
  return model.makes ? asked.toReversed() : asked
}

const foundSchema = z.object({
  data: z.object({ web: z.array(z.object({ url: z.string() })).default([]) }),
})

function askFirecrawl(words: string) {
  return fetchOk("Firecrawl", FIRECRAWL_URL, {
    timeoutMs: 30_000,
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.FIRECRAWL_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query: words, limit: 10, includeDomains: ["x.com"], tbs: "qdr:m" }),
  })
}

/** Loads a few at a time, stopping at X's first refusal. */
async function reload(posts: ReadonlyArray<Stored>) {
  const outcomes = new Map<string, Outcome>()
  let refused = false
  const queue = [...posts]
  const worker = async () => {
    for (let post = queue.shift(); post && !refused; post = queue.shift()) {
      try {
        const content = withLeadAlt(await loadPost(post.id), post.alt)
        outcomes.set(post.id, { kind: "loaded", content })
      } catch (error) {
        const reason = messageOf(error)
        if (error instanceof PostGoneError) outcomes.set(post.id, { kind: "gone", error: reason })
        else if (reason.endsWith(" 429")) refused = true
        else outcomes.set(post.id, { kind: "failed", error: reason })
      }
    }
  }
  await Promise.all(Array.from({ length: X_AT_ONCE }, worker))
  return outcomes
}

/** X, searched through Firecrawl, whose searches are paid for, a month back. */
export const x: Site = {
  name: "X",
  lead,
  allowance: DAILY_SEARCHES,
  gapMs: SEARCH_GAP_MS,
  queries,
  async search(words) {
    const response = await askFirecrawl(words).catch(() => askFirecrawl(words))
    const { data } = foundSchema.parse(await response.json())
    return data.web.flatMap(({ url }) => lead(url) ?? [])
  },
  reload,
}
