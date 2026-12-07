import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"

import { leadMedia, parseEmbed, postId, withLeadAlt, type XPost, type XPostBody } from "./x-posts"

const embedArb = fc
  .record({
    id: fc.stringMatching(/^\d{5,25}$/),
    shown: fc.string({ unit: "grapheme", maxLength: 40 }),
    link: fc.constantFrom("", " https://t.co/dmH0AAdk2z"),
    postedAt: fc
      .date({ min: new Date("2006-03-21"), max: new Date("2100-01-01"), noInvalidDate: true })
      .map((date) => date.toISOString()),
    likes: fc.nat(),
    name: fc.string(),
    handle: fc.stringMatching(/^[A-Za-z0-9_]{1,15}$/),
    avatar: fc.webUrl(),
  })
  .map((post) => ({
    post,
    embed: {
      id_str: post.id,
      text: `${post.shown}${post.link}`,
      // X counts the range in code points, so an emoji is one.
      display_text_range: [0, Array.from(post.shown).length],
      created_at: post.postedAt,
      favorite_count: post.likes,
      user: {
        name: post.name,
        screen_name: post.handle,
        profile_image_url_https: `${post.avatar}/a_normal.jpg`,
      },
    },
  }))

it.prop([embedArb])(
  "reads a post's text within X's display range, without its trailing link, and its author, count and link",
  ({ post, embed }) => {
    const read = parseEmbed(embed)
    expect(read).toMatchObject({
      source: "x",
      id: post.id,
      text: post.shown.trim(),
      postedAt: post.postedAt,
      likes: post.likes,
      author: { name: post.name, handle: post.handle, avatarUrl: `${post.avatar}/a_bigger.jpg` },
      media: [],
      quote: null,
    })
    expect(postId(read.url)).toBe(post.id)
  },
)

it.prop([
  embedArb,
  fc.oneof(
    embedArb.map(({ embed }) => embed),
    fc.constant({ __typename: "TweetTombstone" }),
    fc.constant({}),
    fc.anything(),
  ),
])(
  "reads the post a post quotes as it reads the post itself, and keeps the post when X can't show the quote",
  ({ embed }, quoted) => {
    const unquoted = parseEmbed(embed)
    const read = parseEmbed({ ...embed, quoted_tweet: quoted })
    const readable = (() => {
      try {
        const { source: _source, quote: _quote, ...body } = parseEmbed(quoted)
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

const MAX_720P_BITRATE = 2_500_000
const bitrate = (variant: { bitrate?: number }) => variant.bitrate ?? 0

const variantsArb = fc.uniqueArray(
  fc.record(
    {
      content_type: fc.constantFrom("video/mp4", "video/mp4", "application/x-mpegURL"),
      url: fc.webUrl(),
      bitrate: fc.oneof(
        fc.constantFrom(832_000, 2_176_000, MAX_720P_BITRATE, 10_368_000),
        fc.integer({ min: 0, max: 12_000_000 }),
      ),
    },
    { requiredKeys: ["content_type", "url"] },
  ),
  { selector: (variant) => variant.url, maxLength: 6 },
)

it.prop([variantsArb])(
  "plays a video's sharpest mp4 up to 720p's bitrate, its smallest when all are sharper, and nothing without an mp4",
  (variants) => {
    const [media] = parseEmbed({
      id_str: "2059000000000000001",
      text: "",
      display_text_range: [0, 0],
      created_at: "2026-11-30T00:00:00.000Z",
      favorite_count: 0,
      user: { name: "Maker", screen_name: "maker", profile_image_url_https: "https://x.com/a.jpg" },
      mediaDetails: [
        {
          type: "video",
          media_url_https: "https://pbs.twimg.com/a.jpg",
          original_info: { width: 1280, height: 720 },
          video_info: { variants },
        },
      ],
    }).media
    const mp4s = variants.filter((variant) => variant.content_type === "video/mp4")
    const fitting = mp4s.filter((variant) => bitrate(variant) <= MAX_720P_BITRATE)
    const chosen = mp4s.find((variant) => variant.url === media?.videoUrl)

    if (mp4s.length === 0) {
      expect(media?.videoUrl).toBeNull()
      return
    }
    expect(chosen && bitrate(chosen)).toBe(
      fitting.length > 0 ? Math.max(...fitting.map(bitrate)) : Math.min(...mp4s.map(bitrate)),
    )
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
