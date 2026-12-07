import { fc, it } from "@fast-check/vitest"
import { expect, vi } from "vitest"

import { blueskyLink, blueskyPostRef, playlistDurationMs, readBlueskyPost } from "./bluesky"
import { leadMedia } from "./x-posts"

const DID = "did:plc:727oeq2js3j7ukz3tndao4sd"
const CDN = `https://cdn.bsky.app/img/feed_thumbnail/plain/${DID}`

function view(embed: unknown, extra: Record<string, unknown> = {}) {
  return {
    uri: `at://${DID}/app.bsky.feed.post/3n3kgrlewxc2a`,
    cid: "bafyrei",
    author: {
      did: DID,
      handle: "theo.io",
      displayName: "Theo Sanderson",
      avatar: `https://cdn.bsky.app/img/avatar/plain/${DID}/bafkreid`,
    },
    record: {
      $type: "app.bsky.feed.post",
      text: "all opus 5.5\n\nCAD added to the list of things I'll never do ",
      createdAt: "2026-11-30T19:11:58.809Z",
    },
    embed,
    likeCount: 124,
    indexedAt: "2026-11-30T19:12:00.000Z",
    ...extra,
  }
}

const quoted = {
  $type: "app.bsky.embed.record#viewRecord",
  uri: "at://did:plc:nwjv7rjo5463pko3ndjvngjk/app.bsky.feed.post/3n3ds5aj4g22d",
  author: { did: "did:plc:nwjv7rjo5463pko3ndjvngjk", handle: "atelier-fan.com" },
  value: { text: "Seedream 5.5 is in", createdAt: "2026-11-28T03:00:00.000Z" },
  indexedAt: "2026-11-28T03:00:01.000Z",
  likeCount: 36,
  embeds: [
    {
      $type: "app.bsky.embed.images#view",
      images: [{ thumb: `${CDN}/q`, fullsize: "https://x.test/q", alt: "" }],
    },
  ],
}

it("reads a video post into a card's post, linking to it on bsky.app by DID", () => {
  const post = readBlueskyPost(
    view({
      $type: "app.bsky.embed.video#view",
      cid: "bafkreie",
      playlist: "https://video.bsky.app/watch/did/bafkreie/playlist.m3u8",
      thumbnail: "https://video.bsky.app/watch/did/bafkreie/thumbnail.jpg",
      aspectRatio: { height: 1920, width: 1080 },
      presentation: "default",
    }),
  )

  expect(post).toEqual({
    source: "bluesky",
    id: "3n3kgrlewxc2a",
    url: `https://bsky.app/profile/${DID}/post/3n3kgrlewxc2a`,
    author: {
      name: "Theo Sanderson",
      handle: "theo.io",
      avatarUrl: `https://cdn.bsky.app/img/avatar_thumbnail/plain/${DID}/bafkreid`,
    },
    text: "all opus 5.5\n\nCAD added to the list of things I'll never do",
    postedAt: "2026-11-30T19:11:58.809Z",
    likes: 124,
    media: [
      {
        kind: "video",
        previewUrl: "https://video.bsky.app/watch/did/bafkreie/thumbnail.jpg",
        width: 1080,
        height: 1920,
        alt: null,
        videoUrl: "https://video.bsky.app/watch/did/bafkreie/playlist.m3u8",
        durationMs: null,
      },
    ],
    quote: null,
  })
})

it("reads images and gallery items, sizing one without an aspect ratio as square", () => {
  const images = readBlueskyPost(
    view({
      $type: "app.bsky.embed.images#view",
      images: [
        {
          thumb: `${CDN}/a`,
          fullsize: "",
          alt: "Prunes",
          aspectRatio: { width: 972, height: 1459 },
        },
        { thumb: `${CDN}/b`, fullsize: "", alt: "" },
      ],
    }),
  )
  expect(
    images.media.map(({ previewUrl, width, height, alt }) => ({ previewUrl, width, height, alt })),
  ).toEqual([
    { previewUrl: `${CDN}/a`, width: 972, height: 1459, alt: "Prunes" },
    { previewUrl: `${CDN}/b`, width: 1000, height: 1000, alt: null },
  ])

  const gallery = readBlueskyPost(
    view({
      $type: "app.bsky.embed.gallery#view",
      items: [
        { $type: "app.bsky.embed.gallery#viewImage", thumbnail: `${CDN}/c`, fullsize: "", alt: "" },
        { $type: "app.bsky.embed.gallery#viewSomethingNew" },
      ],
    }),
  )
  expect(gallery.media.map((media) => media.previewUrl)).toEqual([`${CDN}/c`])
})

it("reads no media from a link card", () => {
  const post = readBlueskyPost(
    view({ $type: "app.bsky.embed.external#view", external: { uri: "https://a.test" } }),
  )
  expect(post.media).toEqual([])
})

it("reads a quoted post, and leads with its media when the quote has none", () => {
  const post = readBlueskyPost(view({ $type: "app.bsky.embed.record#view", record: quoted }))

  expect(post.quote).toMatchObject({
    url: "https://bsky.app/profile/did:plc:nwjv7rjo5463pko3ndjvngjk/post/3n3ds5aj4g22d",
    author: { name: "atelier-fan.com", avatarUrl: "" },
    likes: 36,
  })
  expect(leadMedia(post).map((media) => media.previewUrl)).toEqual([`${CDN}/q`])
})

it("reads a quote post's own media apart from the post it quotes", () => {
  const post = readBlueskyPost(
    view({
      $type: "app.bsky.embed.recordWithMedia#view",
      record: { $type: "app.bsky.embed.record#view", record: quoted },
      media: {
        $type: "app.bsky.embed.images#view",
        images: [{ thumb: `${CDN}/own`, fullsize: "", alt: "" }],
      },
    }),
  )

  expect(post.media.map((media) => media.previewUrl)).toEqual([`${CDN}/own`])
  expect(post.quote?.media.map((media) => media.previewUrl)).toEqual([`${CDN}/q`])
})

it("reads the media of a quoted post that quotes another", () => {
  const nested = {
    ...quoted,
    embeds: [
      {
        $type: "app.bsky.embed.recordWithMedia#view",
        record: { $type: "app.bsky.embed.record#view", record: { uri: "at://carol" } },
        media: quoted.embeds[0],
      },
    ],
  }
  const post = readBlueskyPost(view({ $type: "app.bsky.embed.record#view", record: nested }))
  expect(leadMedia(post).map((media) => media.previewUrl)).toEqual([`${CDN}/q`])
})

it("keeps a post whose quoted record isn't a readable post", () => {
  const post = readBlueskyPost(
    view({
      $type: "app.bsky.embed.record#view",
      record: { $type: "app.bsky.embed.record#viewNotFound", uri: "at://x", notFound: true },
    }),
  )
  expect(post.quote).toBeNull()
})

const rkey = fc.stringMatching(/^[a-z2-7]{13}$/)
const did = fc.stringMatching(/^did:plc:[a-z2-7]{24}$/)
const actor = fc.oneof(did, fc.stringMatching(/^[A-Za-z0-9-]{1,12}\.[A-Za-z]{2,8}$/))

it.prop([
  actor,
  rkey,
  fc.constantFrom("https://", "http://www.", ""),
  fc.constantFrom("", "?ref=1", "/"),
])(
  "reads the author and record key back from any bsky.app link to a post",
  (author, key, prefix, suffix) => {
    const ref = { actor: author.toLowerCase(), rkey: key }

    expect(blueskyPostRef(`${prefix}bsky.app/profile/${author}/post/${key}${suffix}`)).toEqual(ref)
    expect(blueskyPostRef(blueskyLink(ref))).toEqual(ref)
    expect(blueskyPostRef(`https://bsky.app/profile/${author}/feed/${key}`)).toBeNull()
    expect(blueskyPostRef(`https://x.com/${author}/status/2107552426148745491`)).toBeNull()
  },
)

it.prop([did, rkey, fc.constantFrom("theo.io", "atelier-fan.com")])(
  "links a post at any AT URI to bsky.app by its author's DID, which reads back as that post",
  (author, key, handle) => {
    const post = readBlueskyPost(
      view(undefined, {
        uri: `at://${author}/app.bsky.feed.post/${key}`,
        author: { did: author, handle },
      }),
    )

    expect(post.id).toBe(key)
    expect(post.url).toBe(blueskyLink({ actor: author, rkey: key }))
    expect(blueskyPostRef(post.url)).toEqual({ actor: author, rkey: key })
  },
)

const size = fc.record({
  width: fc.integer({ min: -5, max: 4000 }),
  height: fc.integer({ min: -5, max: 4000 }),
})
const often = <T, U>(usual: fc.Arbitrary<T>, odd: fc.Arbitrary<U>) =>
  fc.oneof({ arbitrary: usual, weight: 4 }, { arbitrary: odd, weight: 1 })
const image = fc.record(
  {
    thumb: often(fc.constant(`${CDN}/a`), fc.constant("not a url")),
    thumbnail: often(fc.constant(`${CDN}/b`), fc.constant("not a url")),
    playlist: fc.constant("https://video.bsky.app/watch/did/bafkreie/playlist.m3u8"),
    alt: fc.string(),
    aspectRatio: often(size, fc.anything()),
    presentation: fc.constantFrom("default", "gif"),
  },
  { requiredKeys: ["thumb", "thumbnail", "playlist"] },
)
const embed = fc.oneof(
  fc.anything(),
  fc.record({ $type: fc.constant("app.bsky.embed.images#view"), images: fc.array(image) }),
  fc.record({ $type: fc.constant("app.bsky.embed.gallery#view"), items: fc.array(image) }),
  image.map((video) => ({ $type: "app.bsky.embed.video#view", ...video })),
)

it.prop([
  fc.oneof(
    embed,
    embed.map((media) => ({
      $type: "app.bsky.embed.recordWithMedia#view",
      record: { record: quoted },
      media,
    })),
  ),
])("reads any embed, however new or malformed, as media it can size", (raw) => {
  const post = readBlueskyPost(view(raw))

  for (const media of [...post.media, ...(post.quote?.media ?? [])]) {
    expect(media.width).toBeGreaterThan(0)
    expect(media.height).toBeGreaterThan(0)
    expect(URL.canParse(media.previewUrl)).toBe(true)
  }
})

it.prop(
  [
    fc.array(fc.integer({ min: 0, max: 20_000 }), { maxLength: 8 }),
    fc.constantFrom(
      "360p/video.m3u8?session_id=s",
      "https://video.test/elsewhere/video.m3u8",
      "/root/video.m3u8",
    ),
  ],
  { numRuns: 30 },
)("reads a video's length from its first stream's segments", async (segments, stream) => {
  const playlist = "https://video.test/watch/a/playlist.m3u8"
  const playlists: Record<string, string> = {
    [playlist]: `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=895479,RESOLUTION=360x640\n${stream}\n720p/video.m3u8\n`,
    [new URL(stream, playlist).href]: [
      "#EXTM3U",
      ...segments.flatMap((ms, index) => [
        `#EXTINF:${(ms / 1000).toFixed(3)},`,
        `video${index}.ts`,
      ]),
      "#EXT-X-ENDLIST",
    ].join("\n"),
  }
  vi.stubGlobal(
    "fetch",
    async (url: string) =>
      new Response(playlists[url] ?? "", { status: url in playlists ? 200 : 404 }),
  )

  try {
    const total = segments.reduce((sum, ms) => sum + ms, 0)
    expect(await playlistDurationMs(playlist)).toBe(total > 0 ? total : null)
  } finally {
    vi.unstubAllGlobals()
  }
})
