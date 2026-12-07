import { fc, it } from "@fast-check/vitest"
import { expect, vi } from "vitest"

import {
  leadMedia,
  loadPost,
  parseEmbed,
  postId,
  PostGoneError,
  withLeadAlt,
  type XPost,
  type XPostBody,
} from "./x-posts"

it("reads a post from X's embed data without its trailing media link", () => {
  const post = parseEmbed({
    id_str: "2097402355251593558",
    text: "Passed the mirror test 🧊 https://t.co/dmH0AAdk2z",
    display_text_range: [0, 24],
    created_at: "2026-09-08T19:11:04.000Z",
    favorite_count: 2905,
    user: {
      name: "Dan",
      screen_name: "DanDr1s",
      profile_image_url_https: "https://pbs.twimg.com/profile_images/1/a_normal.jpg",
    },
    mediaDetails: [
      {
        type: "animated_gif",
        media_url_https: "https://pbs.twimg.com/tweet_video_thumb/a.jpg",
        original_info: { width: 2530, height: 2506 },
        ext_alt_text: "Two cubes and their reflection",
        video_info: {
          duration_millis: 16068,
          variants: [
            { content_type: "application/x-mpegURL", url: "https://video.twimg.com/a.m3u8" },
            { content_type: "video/mp4", bitrate: 832000, url: "https://video.twimg.com/360.mp4" },
            { content_type: "video/mp4", bitrate: 2176000, url: "https://video.twimg.com/720.mp4" },
            { content_type: "video/mp4", bitrate: 10368000, url: "https://video.twimg.com/4k.mp4" },
          ],
        },
      },
    ],
  })

  expect(post).toMatchObject({
    url: "https://x.com/DanDr1s/status/2097402355251593558",
    text: "Passed the mirror test 🧊",
    author: { avatarUrl: "https://pbs.twimg.com/profile_images/1/a_bigger.jpg" },
    media: [
      {
        kind: "gif",
        width: 2530,
        height: 2506,
        alt: "Two cubes and their reflection",
        videoUrl: "https://video.twimg.com/720.mp4",
        durationMs: 16068,
      },
    ],
  })
})

const quoted = {
  id_str: "2001810875485950383",
  text: "Gemini flaunting in Tamil at Devhouse SF! https://t.co/PKuL5sT0d1",
  display_text_range: [0, 41],
  created_at: "2025-12-19T00:24:39.000Z",
  favorite_count: 14,
  user: {
    name: "Dhanush",
    screen_name: "geeky_dan",
    profile_image_url_https: "https://pbs.twimg.com/profile_images/2/b_normal.jpg",
  },
  mediaDetails: [
    {
      type: "video",
      media_url_https: "https://pbs.twimg.com/amplify_video_thumb/1/img/a.jpg",
      original_info: { width: 3840, height: 2160 },
      video_info: {
        duration_millis: 42000,
        variants: [
          { content_type: "video/mp4", bitrate: 2176000, url: "https://video.twimg.com/a.mp4" },
        ],
      },
    },
  ],
}

function quotePost(media: Array<unknown>, quotedTweet: unknown) {
  return parseEmbed({
    id_str: "2001830523711426644",
    text: "Demo below showing Gemini Live speaking Tamil: https://t.co/x",
    display_text_range: [0, 46],
    created_at: "2025-12-19T01:42:43.000Z",
    favorite_count: 70,
    user: {
      name: "Paige",
      screen_name: "DynamicWebPaige",
      profile_image_url_https: "https://pbs.twimg.com/a.jpg",
    },
    mediaDetails: media,
    quoted_tweet: quotedTweet,
  })
}

it("reads the post a quote post quotes, and leads with its media when the quote has none", () => {
  const post = quotePost([], quoted)

  expect(post.quote).toMatchObject({
    url: "https://x.com/geeky_dan/status/2001810875485950383",
    text: "Gemini flaunting in Tamil at Devhouse SF!",
    author: {
      handle: "geeky_dan",
      avatarUrl: "https://pbs.twimg.com/profile_images/2/b_bigger.jpg",
    },
    media: [{ kind: "video", videoUrl: "https://video.twimg.com/a.mp4", durationMs: 42000 }],
  })
  expect(leadMedia(post)).toEqual(post.quote?.media)
})

it("keeps a post whose quoted post X can't show", () => {
  const post = quotePost([], { __typename: "TweetTombstone" })

  expect(post.quote).toBeNull()
  expect(post.text).toBe("Demo below showing Gemini Live speaking Tamil:")
})

it.each([
  ["a 404", () => new Response("", { status: 404 })],
  ["an empty answer", () => Response.json({})],
  ["a tombstone", () => Response.json({ __typename: "TweetTombstone" })],
])(
  "reads %s from X as a post that's gone, and anything else wrong as a failure",
  async (_, answer) => {
    vi.stubGlobal("fetch", async () => answer())
    try {
      await expect(loadPost("2059000000000000001")).rejects.toBeInstanceOf(PostGoneError)
      vi.stubGlobal("fetch", async () => Response.json({ id_str: "2059000000000000001" }))
      await expect(loadPost("2059000000000000001")).rejects.not.toBeInstanceOf(PostGoneError)
    } finally {
      vi.unstubAllGlobals()
    }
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
