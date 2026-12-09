import { z } from "zod"

import { fetchOk } from "../providers/utils"
import { fetchPublic } from "./public-fetch"

const ALGOLIA = "https://hn.algolia.com/api/v1/search"
const ITEM_URL = /^https:\/\/news\.ycombinator\.com\/item\?id=(\d{1,10})$/
const MAX_TEXT = 2_000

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

export type HnHit = z.infer<typeof hitSchema>

export const hnKey = (id: string) => `hn:${id}`
export const hnItemUrl = (id: string) => `https://news.ycombinator.com/item?id=${id}`

/** The item id in a discussion link, or null. */
export function hnItemId(url: string) {
  return ITEM_URL.exec(url)?.[1] ?? null
}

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

export function readHit(hit: HnHit): Omit<HnStory, "cover"> {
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
export async function searchHnAnswers(params: Record<string, string>) {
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

/** Algolia's search; hits without a link or a field this reads are left out. */
export async function searchHn(params: Record<string, string>) {
  return (await searchHnAnswers(params)).hits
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
export async function loadCover(site: string): Promise<HnCover | null> {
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

/** Reads a story by its discussion link, and its site's preview image when it has one. */
export async function loadHnPost(url: string): Promise<HnStory> {
  const id = hnItemId(url)
  if (!id) throw new Error(`Not a Hacker News link: ${url}`)
  const [hit] = await searchHn({ tags: `story,story_${id}`, hitsPerPage: "1" })
  if (!hit) throw new Error(`Hacker News has no story with a link at ${url}`)
  const post = readHit(hit)
  const cover = await loadCover(post.site).catch(() => null)
  return { ...post, cover }
}
