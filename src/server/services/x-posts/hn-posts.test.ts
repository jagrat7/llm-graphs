import { fc, it } from "@fast-check/vitest"
import { encode } from "jpeg-js"
import { PNG } from "pngjs"
import { expect } from "vitest"

import {
  coverLink,
  decodeEntities,
  hitSchema,
  hnItemId,
  hnItemUrl,
  imageSize,
  metaTags,
  plainText,
  readHit,
} from "./hn-posts"
import { fetchPublic, isPublicAddress } from "./public-fetch"

it("reads a Show HN story, its text as plain paragraphs", () => {
  const hit = hitSchema.parse({
    objectID: "50137820",
    title: "Show HN: 500 clocks in one 6.3 MB HTML file by Opus 5.5",
    url: "https://tkgally.github.io/500-clocks/",
    author: "tkgally",
    created_at: "2026-10-18T04:04:58Z",
    points: 75,
    num_comments: 32,
    story_text:
      'I&#x27;ve been testing models.<p>Summary: <a href="https:&#x2F;&#x2F;github.com&#x2F;a" rel="nofollow">https:&#x2F;&#x2F;github.com&#x2F;a</a>',
  })

  expect(readHit(hit)).toEqual({
    source: "hn",
    id: "hn:50137820",
    url: "https://news.ycombinator.com/item?id=50137820",
    site: "https://tkgally.github.io/500-clocks/",
    title: "500 clocks in one 6.3 MB HTML file by Opus 5.5",
    text: "I've been testing models.\n\nSummary: https://github.com/a",
    author: "tkgally",
    postedAt: "2026-10-18T04:04:58.000Z",
    points: 75,
    comments: 32,
  })
})

it("takes only stories that link somewhere on the web", () => {
  const story = {
    objectID: "1",
    title: "Show HN: x",
    author: "a",
    created_at: "2026-10-18T04:04:58Z",
    points: 1,
  }
  expect(hitSchema.safeParse({ ...story, url: null }).success).toBe(false)
  expect(hitSchema.safeParse({ ...story, url: "javascript:alert(1)" }).success).toBe(false)
  expect(hitSchema.safeParse({ ...story, url: "https://a.dev" }).success).toBe(true)
})

const itemId = fc.stringMatching(/^[1-9]\d{0,9}$/)

it.prop([itemId, fc.constantFrom("&p=2", "#comments", "/", "x")])(
  "reads the item id from a discussion link only",
  (id, tail) => {
    expect(hnItemId(hnItemUrl(id))).toBe(id)
    expect(hnItemId(hnItemUrl(id) + tail)).toBeNull()
    expect(hnItemId(`https://evil.dev/item?id=${id}`)).toBeNull()
  },
)

const NAMED: Record<string, ReadonlyArray<string>> = {
  "&": ["&amp;", "&AMP;"],
  "<": ["&lt;"],
  ">": ["&gt;"],
  '"': ["&quot;"],
  "'": ["&apos;"],
}

/** Text written out with any mix of named, decimal and hex entities. */
const encoded = fc
  .array(
    fc.record({
      char: fc.string({ unit: "binary", minLength: 1, maxLength: 1 }),
      form: fc.constantFrom("raw", "named", "decimal", "hex", "HEX"),
    }),
  )
  .map((chars) => ({
    text: chars.map(({ char }) => char).join(""),
    html: chars
      .map(({ char, form }) => {
        const point = char.codePointAt(0) ?? 0
        if (form === "raw" && char !== "&") return char
        if (form === "named" && NAMED[char]) return NAMED[char][point % NAMED[char].length]
        if (point === 0) return char
        if (form === "hex") return `&#x${point.toString(16)};`
        if (form === "HEX") return `&#X${point.toString(16).toUpperCase()};`
        return `&#${point};`
      })
      .join(""),
  }))

it.prop([encoded])("decodes any text written out in entities back to itself", ({ text, html }) => {
  expect(decodeEntities(html)).toBe(text)
})

const longText = fc.string().map((text) => text.repeat(Math.ceil(2_500 / (text.length + 1))))

it.prop([fc.oneof(fc.string(), longText)])(
  "keeps a story's text trimmed and within 2,000 characters, and plain text as it is",
  (html) => {
    const text = plainText(html)
    expect(text.length).toBeLessThanOrEqual(2_000)
    expect(text).toBe(text.trim())
    if (!/[<&]/.test(html) && html.trim().length <= 2_000) expect(text).toBe(html.trim())
  },
)

const escapeAttribute = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")

const metaTag = fc.record({
  name: fc.constantFrom("og:image", "OG:Image:Alt", "twitter:image", "og:image:secure_url"),
  key: fc.constantFrom("property", "name", "PROPERTY"),
  content: fc.string(),
  quote: fc.constantFrom('"', "'"),
  contentFirst: fc.boolean(),
})

it.prop([fc.array(metaTag, { maxLength: 8 })])(
  "reads each meta tag's content back, the first of each name winning",
  (tags) => {
    const html = tags
      .map(({ name, key, content, quote, contentFirst }) => {
        const attributes = [
          `${key}=${quote}${name}${quote}`,
          `content=${quote}${escapeAttribute(content)}${quote}`,
        ]
        return `<meta charset="utf-8"><meta ${(contentFirst ? attributes.toReversed() : attributes).join(" ")}>`
      })
      .join("\n")

    const read = metaTags(html)
    for (const name of new Set(tags.map((tag) => tag.name.toLowerCase()))) {
      const first = tags.find((tag) => tag.name.toLowerCase() === name && tag.content.trim() !== "")
      expect(read.get(name)).toBe(first?.content.trim())
    }
  },
)

const COVER_TAGS = ["og:image:secure_url", "og:image", "og:image:url", "twitter:image"]
const link = fc.oneof(
  fc.webUrl(),
  fc.string(),
  fc.constantFrom("/card.jpg", "//cdn.dev/card.png", "http://a.dev/card.jpg", "https://[bad"),
)

it.prop([fc.dictionary(fc.constantFrom(...COVER_TAGS), link), fc.webUrl()])(
  "takes a site's preview image only over https, whenever one of its tags gives one",
  (tags, page) => {
    const cover = coverLink(new Map(Object.entries(tags)), page)

    if (cover != null) expect(new URL(cover).protocol).toBe("https:")
    if (Object.values(tags).some((value) => URL.canParse(value) && value.startsWith("https://"))) {
      expect(cover).not.toBeNull()
    }
  },
)

it("finds a site's preview image, resolved against the page and only over https", () => {
  const tags = metaTags(`<head>
    <meta charset="utf-8">
    <meta content="/img/card.jpg?a=1&amp;b=2" property="og:image">
    <meta property='og:image:alt' content='A painted canvas'>
    <meta name="twitter:image" content="https://cdn.dev/other.png">
  </head>`)

  expect(tags.get("og:image:alt")).toBe("A painted canvas")
  expect(coverLink(tags, "https://stillwet.art/")).toBe("https://stillwet.art/img/card.jpg?a=1&b=2")
  expect(coverLink(tags, "http://stillwet.art/")).toBe("https://cdn.dev/other.png")
  expect(coverLink(new Map([["twitter:image", "https://cdn.dev/a.png"]]), "https://a.dev/")).toBe(
    "https://cdn.dev/a.png",
  )
  expect(coverLink(new Map(), "https://a.dev/")).toBeNull()
  expect(
    coverLink(
      new Map([
        ["og:image", "http://a.dev/card.jpg"],
        ["og:image:secure_url", "https://a.dev/card.jpg"],
      ]),
      "https://a.dev/",
    ),
  ).toBe("https://a.dev/card.jpg")
  expect(
    coverLink(
      new Map([
        ["og:image", "https://[bad"],
        ["twitter:image", "https://a.dev/card.png"],
      ]),
      "https://a.dev/",
    ),
  ).toBe("https://a.dev/card.png")
})

const side = fc.integer({ min: 1, max: 48 })

it.prop([side, side], { numRuns: 30 })(
  "reads the size of any PNG or JPEG an encoder writes",
  (width, height) => {
    const png = new PNG({ width, height })
    const jpeg = encode({ width, height, data: new Uint8Array(width * height * 4) }, 80).data

    expect(imageSize(PNG.sync.write(png))).toEqual({ width, height, format: "png" })
    expect(imageSize(Buffer.from(jpeg))).toEqual({ width, height, format: "jpeg" })
  },
)

/** A JPEG's start, its APP segments, then a frame of the given size. */
function jpegHeader(
  width: number,
  height: number,
  segments: ReadonlyArray<number>,
  marker: number,
) {
  const parts = [Buffer.from([0xff, 0xd8])]
  for (const [index, length] of segments.entries()) {
    const segment = Buffer.alloc(4 + length)
    segment.writeUInt8(0xff, 0)
    segment.writeUInt8(0xe0 + (index % 16), 1)
    segment.writeUInt16BE(2 + length, 2)
    parts.push(segment)
  }
  const frame = Buffer.alloc(19)
  frame.writeUInt8(0xff, 0)
  frame.writeUInt8(marker, 1)
  frame.writeUInt16BE(17, 2)
  frame.writeUInt8(8, 4)
  frame.writeUInt16BE(height, 5)
  frame.writeUInt16BE(width, 7)
  parts.push(frame)
  return Buffer.concat(parts)
}

function header(format: "png" | "gif" | "webp", width: number, height: number) {
  if (format === "png") {
    const png = Buffer.alloc(24)
    png.writeUInt32BE(0x89504e47, 0)
    png.writeUInt32BE(width, 16)
    png.writeUInt32BE(height, 20)
    return png
  }
  if (format === "gif") {
    const gif = Buffer.alloc(10)
    gif.write("GIF89a", "latin1")
    gif.writeUInt16LE(width, 6)
    gif.writeUInt16LE(height, 8)
    return gif
  }
  const webp = Buffer.alloc(30)
  webp.write("RIFF", 0, "latin1")
  webp.write("WEBPVP8X", 8, "latin1")
  webp.writeUIntLE(width - 1, 24, 3)
  webp.writeUIntLE(height - 1, 27, 3)
  return webp
}

it.prop([
  fc.constantFrom("png", "gif", "webp", "jpeg"),
  fc.integer({ min: 1, max: 0xffff }),
  fc.integer({ min: 1, max: 0xffff }),
  fc.array(fc.nat({ max: 60 }), { maxLength: 4 }),
  fc.constantFrom(0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf),
])(
  "reads an image's size from its first bytes, past any segments before a JPEG's frame",
  (format, width, height, segments, marker) => {
    const bytes =
      format === "jpeg"
        ? jpegHeader(width, height, segments, marker)
        : header(format, width, height)
    expect(imageSize(bytes)).toEqual({ width, height, format })
  },
)

it.prop([
  fc.oneof(
    fc.uint8Array(),
    fc.uint8Array().map((bytes) => new Uint8Array([0xff, 0xd8, ...bytes])),
  ),
])("answers null or a size for any bytes, never throwing", (bytes) => {
  const size = imageSize(Buffer.from(bytes))
  if (size) {
    expect(Number.isInteger(size.width) && size.width >= 0).toBe(true)
    expect(Number.isInteger(size.height) && size.height >= 0).toBe(true)
  }
})

it("tells public addresses from private ones", () => {
  expect(isPublicAddress("93.184.216.34")).toBe(true)
  expect(isPublicAddress("2606:4700::1111")).toBe(true)
  for (const address of ["::1", "::", "fd00::1", "fe80::1", "not an address"]) {
    expect(isPublicAddress(address), address).toBe(false)
  }
})

const PRIVATE_V4 = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const

const toNumber = (address: string) =>
  address.split(".").reduce((sum, octet) => sum * 256 + Number(octet), 0)
const dotted = (value: number) =>
  [24, 16, 8, 0].map((shift) => Math.floor(value / 2 ** shift) % 256).join(".")
/** An IPv4 address as IPv6 writes it, and as a URL's host normalises it. */
const mapped = (value: number) => [
  `::ffff:${dotted(value)}`,
  `::ffff:${Math.floor(value / 65_536).toString(16)}:${(value % 65_536).toString(16)}`,
]

const privateV4 = fc
  .record({ range: fc.constantFrom(...PRIVATE_V4), host: fc.nat({ max: 2 ** 32 - 1 }) })
  .map(({ range: [network, prefix], host }) => toNumber(network) + (host % 2 ** (32 - prefix)))

it.prop([privateV4])(
  "never takes a private IPv4 address as public, however it's written",
  (address) => {
    for (const form of [dotted(address), ...mapped(address)]) {
      expect(isPublicAddress(form), form).toBe(false)
    }
  },
)

it.prop([fc.oneof(privateV4, fc.nat({ max: 2 ** 32 - 1 }))])(
  "judges an IPv4 address the same written as IPv6",
  (address) => {
    for (const form of mapped(address)) {
      expect(isPublicAddress(form), form).toBe(isPublicAddress(dotted(address)))
    }
  },
)

it("won't fetch a private address, an odd port or a non-web scheme", async () => {
  const options = { accept: "text/html", maxBytes: 1024, timeoutMs: 1_000 }
  await expect(fetchPublic("http://127.0.0.1/", options)).rejects.toThrow("Won't fetch")
  await expect(fetchPublic("http://[::1]/", options)).rejects.toThrow("Won't fetch")
  await expect(fetchPublic("https://a.dev:8443/", options)).rejects.toThrow("Won't fetch")
  await expect(fetchPublic("file:///etc/passwd", options)).rejects.toThrow("Won't fetch")
  await expect(fetchPublic("http://localhost/", options)).rejects.toThrow("not a public address")
})
