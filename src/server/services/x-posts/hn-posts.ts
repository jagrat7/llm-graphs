import { z } from "zod"

import { HN_AT_ONCE, HN_SEARCH_GAP_MS, MIN_POINTS } from "#/packages/contracts"

import { fetchOk } from "../providers/utils"
import type { HnCover, HnStory } from "./post"
import { fetchPublic } from "./public-fetch"
import {
  chunks,
  missing,
  type Candidate,
  type Lead,
  type Outcome,
  type Site,
  type Stored,
} from "./site"
import { messageOf } from "./steps"

const ALGOLIA = "https://hn.algolia.com/api/v1/search"
const ITEM_LINK = /^(?:https?:\/\/)?news\.ycombinator\.com\/item\?id=(\d{1,10})(?:[&#]|$)/
const MAX_TEXT = 2_000

export const hitSchema = z.object({
  objectID: z.string().regex(/^\d{1,10}$/),
  title: z.string(),
  url: z.url({ protocol: /^https?$/ }),
  author: z.string(),
  created_at: z.iso.datetime({ offset: true }),
  points: z.number().int().nonnegative(),
  num_comments: z.number().int().nonnegative().nullish(),
  story_text: z.string().nullish(),
})

type HnHit = z.infer<typeof hitSchema>

export const hnKey = (id: string) => `hn:${id}`
const hnItemUrl = (id: string) => `https://news.ycombinator.com/item?id=${id}`

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }

export function decodeEntities(text: string) {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, code: string) => {
    if (code[0] !== "#") return ENTITIES[code.toLowerCase()] ?? entity
    const point =
      code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : Number(code.slice(1))
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : entity
  })
}

/** Hacker News's comment HTML as plain text, with paragraphs kept. */
export function plainText(html: string) {
  const text = decodeEntities(
    html
      .replace(/<p>/gi, "\n\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]*>/g, ""),
  ).trim()
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text
}

function readHit(hit: HnHit): Omit<HnStory, "cover"> {
  return {
    source: "hn",
    id: hnKey(hit.objectID),
    url: hnItemUrl(hit.objectID),
    site: hit.url,
    title: hit.title.replace(/^Show HN:\s*/i, ""),
    text: plainText(hit.story_text ?? ""),
    author: hit.author,
    postedAt: new Date(hit.created_at).toISOString(),
    points: hit.points,
    comments: hit.num_comments ?? 0,
  }
}

const hitsSchema = z.object({ hits: z.array(z.unknown()) })

const objectIdSchema = z.object({ objectID: z.string() })

/**
 * Algolia's search: the hits this reads, the item ids of those it can't, and how many it can't
 * even tell apart.
 */
async function askAlgolia(params: Record<string, string>) {
  const query = new URLSearchParams(params)
  const response = await fetchOk("Hacker News", `${ALGOLIA}?${query}`, { timeoutMs: 10_000 })
  const hits: Array<z.infer<typeof hitSchema>> = []
  const unreadable = new Set<string>()
  let unidentified = 0
  for (const raw of hitsSchema.parse(await response.json()).hits) {
    const hit = hitSchema.safeParse(raw)
    if (hit.success) hits.push(hit.data)
    else {
      const id = objectIdSchema.safeParse(raw).data?.objectID
      if (id) unreadable.add(id)
      else unidentified++
    }
  }
  return { hits, unreadable, unidentified }
}

type ImageSize = { width: number; height: number; format: "png" | "jpeg" | "gif" | "webp" }

/** An image's size from its first bytes, or null when it isn't a PNG, JPEG, GIF or WebP. */
export function imageSize(bytes: Buffer): ImageSize | null {
  try {
    if (bytes.readUInt32BE(0) === 0x89504e47) {
      return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), format: "png" }
    }
    if (bytes.toString("latin1", 0, 4) === "GIF8") {
      return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8), format: "gif" }
    }
    if (bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") {
      const chunk = bytes.toString("latin1", 12, 16)
      if (chunk === "VP8 ") {
        const width = bytes.readUInt16LE(26) & 0x3fff
        const height = bytes.readUInt16LE(28) & 0x3fff
        return { width, height, format: "webp" }
      }
      if (chunk === "VP8L") {
        const bits = bytes.readUInt32LE(21)
        return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1, format: "webp" }
      }
      if (chunk === "VP8X") {
        const width = bytes.readUIntLE(24, 3) + 1
        const height = bytes.readUIntLE(27, 3) + 1
        return { width, height, format: "webp" }
      }
      return null
    }
    if (bytes[0] === 0xff && bytes[1] === 0xd8) {
      let offset = 2
      while (offset + 9 < bytes.length) {
        if (bytes[offset] !== 0xff) return null
        const marker = bytes[offset + 1]
        if (marker === 0xff) {
          offset++
          continue
        }
        // Start of frame, other than the huffman, arithmetic and lossless-table markers.
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          const height = bytes.readUInt16BE(offset + 5)
          const width = bytes.readUInt16BE(offset + 7)
          return { width, height, format: "jpeg" }
        }
        offset += 2 + bytes.readUInt16BE(offset + 2)
      }
    }
  } catch {
    return null
  }
  return null
}

const ATTRIBUTE = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g

/** The page's `og:` and `twitter:` meta tags, first one of each name winning. */
export function metaTags(html: string) {
  const tags = new Map<string, string>()
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attributes = new Map(
      [...tag.matchAll(ATTRIBUTE)].map(([, name, ...values]) => [
        name.toLowerCase(),
        decodeEntities(values.find((value) => value != null) ?? ""),
      ]),
    )
    const name = (attributes.get("property") ?? attributes.get("name"))?.toLowerCase()
    const content = attributes.get("content")?.trim()
    if (name && content && !tags.has(name)) tags.set(name, content)
  }
  return tags
}

const PAGE_BYTES = 512 * 1024
const IMAGE_HEADER_BYTES = 256 * 1024
const SITE_TIMEOUT_MS = 8_000

const COVER_TAGS = ["og:image:secure_url", "og:image", "og:image:url", "twitter:image"]

/** Where the site's preview image is: the first tag that gives an https link the page can load. */
export function coverLink(tags: ReadonlyMap<string, string>, pageUrl: string) {
  for (const name of COVER_TAGS) {
    const link = tags.get(name)
    if (!link) continue
    try {
      const url = new URL(link, pageUrl)
      if (url.protocol === "https:") return url.href
    } catch {}
  }
  return null
}

/** The site's preview image and its size, read without loading the whole image. */
async function loadCover(site: string): Promise<HnCover | null> {
  const page = await fetchPublic(site, {
    accept: "text/html,application/xhtml+xml",
    maxBytes: PAGE_BYTES,
    timeoutMs: SITE_TIMEOUT_MS,
  })
  if (!/html/i.test(page.contentType)) return null
  const tags = metaTags(page.body.toString("utf8"))
  const url = coverLink(tags, page.url)
  if (!url) return null
  const image = await fetchPublic(url, {
    accept: "image/*",
    maxBytes: IMAGE_HEADER_BYTES,
    timeoutMs: SITE_TIMEOUT_MS,
  })
  const size = imageSize(image.body)
  if (!size || size.width === 0 || size.height === 0) return null
  return {
    url,
    width: size.width,
    height: size.height,
    alt: tags.get("og:image:alt") ?? tags.get("twitter:image:alt") ?? null,
  }
}

/** Reads a story by its item id, and its site's preview image when it has one. */
async function loadStory(id: string): Promise<HnStory> {
  const { hits } = await askAlgolia({ tags: `story,story_${id}`, hitsPerPage: "1" })
  if (!hits[0]) throw new Error(`Hacker News has no story with a link at ${hnItemUrl(id)}`)
  const story = readHit(hits[0])
  return { ...story, cover: await loadCover(story.site).catch(() => null) }
}

/** The most of a site's preview image downloaded: anything up to it can be refitted for Jev. */
const SITE_IMAGE_BYTES = 15 * 1024 * 1024

async function loadSiteImage(url: string) {
  const { body } = await fetchPublic(url, {
    accept: "image/png,image/jpeg",
    maxBytes: SITE_IMAGE_BYTES,
    timeoutMs: 10_000,
  })
  return body.length < SITE_IMAGE_BYTES ? body : null
}

function candidate(story: HnStory): Candidate {
  const { cover } = story
  return {
    id: story.id,
    source: "hn",
    url: story.url,
    author: story.author,
    authorKey: hnKey(story.author.toLowerCase()),
    authorHandle: null,
    postedAt: story.postedAt,
    score: story.points,
    minimum: MIN_POINTS,
    words: null,
    text: [story.title, story.text, cover?.alt ?? ""].join("\n"),
    alt: cover?.alt ?? null,
    description: [
      "A Show HN post on Hacker News, a candidate for a gallery of real AI model outputs.",
      "Its link goes to the site the poster made or shows; that site is the post's media.",
      `author: ${story.author}`,
      `posted: ${story.postedAt.slice(0, 10)}  points: ${story.points}  comments: ${story.comments}`,
      `link: ${story.site}`,
      `title: """${story.title}"""`,
      `text: """${story.text.slice(0, 1200)}"""`,
    ].join("\n"),
    previews: cover
      ? [
          {
            label: "gallery photo (site preview)",
            photo: true,
            gallery: true,
            needed: false,
            width: cover.width,
            height: cover.height,
            sizes: [[cover.url, Infinity]],
            load: loadSiteImage,
          },
        ]
      : [],
    plays: true,
    copy: async (alt) => cover && { ...story, cover: { ...cover, alt: cover.alt ?? alt } },
  }
}

const leadTo = (id: string): Lead => ({
  id: hnKey(id),
  source: "hn",
  url: hnItemUrl(id),
  load: async () => candidate(await loadStory(id)),
})

/** The item id in a kept story's. */
const itemOf = (story: Stored) => story.id.replace(/^hn:/, "")

/** Stories' points and text from Algolia, keeping the cover read from each site when it was found. */
async function reload(posts: ReadonlyArray<Stored>) {
  const outcomes = new Map<string, Outcome>()
  const failed = (post: Stored, error: unknown) =>
    outcomes.set(post.id, { kind: "failed", error: messageOf(error) })

  const known = posts.flatMap((post) =>
    post.content?.source === "hn" ? [{ post, cover: post.content.cover }] : [],
  )
  for (const batch of chunks(known, HN_AT_ONCE)) {
    try {
      const ids = batch.map(({ post }) => `story_${itemOf(post)}`)
      const { hits, unreadable, unidentified } = await askAlgolia({
        tags: `story,(${ids.join(",")})`,
        hitsPerPage: String(batch.length),
      })
      const found = new Map(hits.map((hit) => [hnKey(hit.objectID), readHit(hit)]))
      for (const { post, cover } of batch) {
        const story = found.get(post.id)
        outcomes.set(
          post.id,
          story
            ? { kind: "loaded", content: { ...story, cover } }
            : missing("Hacker News", unreadable.has(itemOf(post)), unidentified),
        )
      }
    } catch (error) {
      for (const { post } of batch) failed(post, error)
    }
  }

  for (const post of posts.filter((each) => each.content?.source !== "hn")) {
    try {
      const { cover, ...story } = await loadStory(itemOf(post))
      if (!cover) throw new Error(`${story.site} has no preview image`)
      const content = { ...story, cover: { ...cover, alt: cover.alt ?? post.alt } }
      outcomes.set(post.id, { kind: "loaded", content })
    } catch (error) {
      failed(post, error)
    }
  }
  return outcomes
}

/** Show HN posts on Hacker News, through Algolia's search. */
export const hackerNews: Site = {
  name: "Hacker News",
  lead(input) {
    const id = ITEM_LINK.exec(input)?.[1]
    return id ? leadTo(id) : null
  },
  allowance: null,
  gapMs: HN_SEARCH_GAP_MS,
  // Algolia allows for typos and other orders itself.
  queries: ({ says }) => [says],
  async search(query, since) {
    const { hits } = await askAlgolia({
      query,
      tags: "show_hn",
      numericFilters: `created_at_i>${Math.floor(since / 1000)},points>=${MIN_POINTS}`,
      hitsPerPage: "30",
    })
    return hits.map((hit) => leadTo(hit.objectID))
  },
  reload,
}
