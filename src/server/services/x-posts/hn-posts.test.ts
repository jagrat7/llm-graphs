import { expect, it } from "vitest"

import { coverLink, hitSchema, hnItemId, imageSize, metaTags, readHit } from "./hn-posts"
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

it("reads the item id from a discussion link only", () => {
  expect(hnItemId("https://news.ycombinator.com/item?id=49928566")).toBe("49928566")
  expect(hnItemId("https://news.ycombinator.com/item?id=49928566&p=2")).toBeNull()
  expect(hnItemId("https://evil.dev/item?id=49928566")).toBeNull()
})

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

it("reads an image's size from its first bytes", () => {
  const png = Buffer.alloc(24)
  png.writeUInt32BE(0x89504e47, 0)
  png.writeUInt32BE(1200, 16)
  png.writeUInt32BE(630, 20)
  expect(imageSize(png)).toEqual({ width: 1200, height: 630, format: "png" })

  const jpeg = Buffer.from([
    // Start of image, an APP0 segment of 4 bytes, then a baseline frame of 800 by 600.
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x58, 0x03,
    0x20, 0x03, 0x00, 0x00,
  ])
  expect(imageSize(jpeg)).toEqual({ width: 800, height: 600, format: "jpeg" })

  expect(imageSize(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull()
  expect(imageSize(Buffer.alloc(0))).toBeNull()
})

it("tells public addresses from private ones", () => {
  expect(isPublicAddress("93.184.216.34")).toBe(true)
  expect(isPublicAddress("2606:4700::1111")).toBe(true)
  for (const address of [
    "127.0.0.1",
    "10.1.2.3",
    "172.20.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "::",
    "fd00::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "not an address",
  ]) {
    expect(isPublicAddress(address), address).toBe(false)
  }
})

it("won't fetch a private address, an odd port or a non-web scheme", async () => {
  const options = { accept: "text/html", maxBytes: 1024, timeoutMs: 1_000 }
  await expect(fetchPublic("http://127.0.0.1/", options)).rejects.toThrow("Won't fetch")
  await expect(fetchPublic("http://[::1]/", options)).rejects.toThrow("Won't fetch")
  await expect(fetchPublic("https://a.dev:8443/", options)).rejects.toThrow("Won't fetch")
  await expect(fetchPublic("file:///etc/passwd", options)).rejects.toThrow("Won't fetch")
  await expect(fetchPublic("http://localhost/", options)).rejects.toThrow("not a public address")
})
