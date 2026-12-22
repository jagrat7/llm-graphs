import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"

import { xMedia } from "./test-network"
import { leadMedia, parsePost, postId, withLeadAlt, type XPost, type XPostBody } from "./x-posts"

const statusArb = fc
  .record({
    id: fc.stringMatching(/^\d{5,25}$/),
    text: fc.string({ unit: "grapheme", maxLength: 40 }),
    postedAt: fc.integer({
      min: Date.parse("2006-03-21") / 1000,
      max: Date.parse("2100-01-01") / 1000,
    }),
    likes: fc.nat(),
    name: fc.string(),
    handle: fc.stringMatching(/^[A-Za-z0-9_]{1,15}$/),
    avatar: fc.webUrl(),
  })
  .map((post) => ({
    post,
    status: {
      type: "status",
      id: post.id,
      text: post.text,
      created_timestamp: post.postedAt,
      likes: post.likes,
      author: {
        name: post.name,
        screen_name: post.handle,
        avatar_url: `${post.avatar}/a_200x200.jpg`,
      },
    },
  }))

it.prop([statusArb])("reads a post's text, author, count, date and link", ({ post, status }) => {
  const read = parsePost({ code: 200, status })
  expect(read).toMatchObject({
    source: "x",
    id: post.id,
    text: post.text.trim(),
    likes: post.likes,
    author: { name: post.name, handle: post.handle, avatarUrl: `${post.avatar}/a_bigger.jpg` },
    media: [],
    quote: null,
  })
  expect(Date.parse(read.postedAt)).toBe(post.postedAt * 1000)
  expect(postId(read.url)).toBe(post.id)
})

it.prop([
  statusArb,
  fc.oneof(
    statusArb.map(({ status }) => status),
    fc.constant({ type: "tombstone", reason: "deleted" }),
    fc.anything(),
  ),
])(
  "reads the post a post quotes as it reads the post itself, and keeps the post when the quote can't be shown",
  ({ status }, quoted) => {
    const unquoted = parsePost({ status })
    const read = parsePost({ status: { ...status, quote: quoted } })
    const readable = (() => {
      try {
        const { source: _source, quote: _quote, ...body } = parsePost({ status: quoted })
        return body
      } catch {
        return null
      }
    })()
    expect(read).toEqual({ ...unquoted, quote: readable })
  },
)

it.prop([
  fc.stringMatching(/^[A-Za-z0-9_]{1,15}$/),
  fc.stringMatching(/^\d{5,25}$/),
  fc.domain().filter((domain) => domain !== "x.com"),
])(
  "reads the id back from any link to a post on x.com, and refuses the same link elsewhere",
  (handle, id, elsewhere) => {
    expect(postId(`https://x.com/${handle}/status/${id}`)).toBe(id)
    expect(() => postId(`https://${elsewhere}/${handle}/status/${id}`)).toThrow()
  },
)

const bitrate = (format: { bitrate?: number }) => format.bitrate ?? 0

const formatsArb = fc.uniqueArray(
  fc.record(
    {
      container: fc.constantFrom("mp4", "mp4", "m3u8"),
      url: fc.webUrl(),
      bitrate: fc.oneof(
        fc.constantFrom(832_000, 2_176_000, 10_368_000),
        fc.integer({ min: 0, max: 12_000_000 }),
      ),
    },
    { requiredKeys: ["container", "url"] },
  ),
  { selector: (format) => format.url, maxLength: 6 },
)

it.prop([statusArb, formatsArb])(
  "plays a video's sharpest mp4, and nothing without an mp4",
  ({ status }, formats) => {
    const video = { ...xMedia("video", "https://pbs.twimg.com/a.jpg", 1280, 720), formats }
    const [media] = parsePost({ status: { ...status, media: { all: [video] } } }).media
    const mp4s = formats.filter((format) => format.container === "mp4")
    const chosen = mp4s.find((format) => format.url === media?.videoUrl)

    if (mp4s.length === 0) {
      expect(media?.videoUrl).toBeNull()
      return
    }
    expect(chosen && bitrate(chosen)).toBe(Math.max(...mp4s.map(bitrate)))
  },
)

const mediaArb = fc.array(
  fc.record({
    kind: fc.constantFrom("photo", "video", "gif"),
    previewUrl: fc.webUrl(),
    width: fc.integer({ min: 1, max: 4000 }),
    height: fc.integer({ min: 1, max: 4000 }),
    alt: fc.option(fc.string({ minLength: 1 })),
    videoUrl: fc.constant(null),
    durationMs: fc.constant(null),
  }),
  { maxLength: 3 },
)

const bodyArb = fc.record({
  id: fc.stringMatching(/^\d{5,25}$/),
  url: fc.webUrl(),
  author: fc.record({ name: fc.string(), handle: fc.string(), avatarUrl: fc.webUrl() }),
  text: fc.string(),
  postedAt: fc.constant("2026-11-30T00:00:00.000Z"),
  likes: fc.nat(),
  media: mediaArb,
}) satisfies fc.Arbitrary<XPostBody>

const postArb = fc
  .tuple(
    bodyArb,
    fc.constantFrom("x", "bluesky"),
    fc.oneof(fc.constant(undefined), fc.constant(null), bodyArb),
  )
  .map(([body, source, quote]): XPost => ({ ...body, source, quote }))

it.prop([postArb, fc.string()])(
  "leads with a post's own media, or its quoted post's when it has none, and describes only that lead when its site gave no description",
  (post, alt) => {
    const ownLead = post.media.length > 0 || !post.quote
    const lead = leadMedia(post)
    expect(lead).toEqual(ownLead ? post.media : post.quote?.media)

    const described = withLeadAlt(post, alt)
    const [first, ...rest] = leadMedia(described)
    expect(first?.alt).toBe(lead[0] && (lead[0].alt ?? alt))
    expect(rest).toEqual(lead.slice(1))
    expect({ ...described, media: [], quote: null }).toEqual({ ...post, media: [], quote: null })
    expect(ownLead ? described.quote : described.media).toEqual(ownLead ? post.quote : post.media)
  },
)
