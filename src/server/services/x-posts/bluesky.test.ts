import { expect, it, vi } from "vitest"

import { blueskyPostRef, playlistDurationMs, readBlueskyPost } from "./bluesky"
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

it("only takes links to posts on bsky.app", () => {
  expect(blueskyPostRef("bsky.app/profile/theo.io/post/3n3kgrlewxc2a")).toEqual({
    actor: "theo.io",
    rkey: "3n3kgrlewxc2a",
  })
  expect(blueskyPostRef("https://bsky.app/profile/theo.io/feed/3n3kgrlewxc2a")).toBeNull()
  expect(blueskyPostRef("https://x.com/theo/status/2107552426148745491")).toBeNull()
})

it("reads a video's length from its first stream's segments", async () => {
  const playlists: Record<string, string> = {
    "https://video.test/watch/a/playlist.m3u8":
      "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=895479,RESOLUTION=360x640\n360p/video.m3u8?session_id=s\n",
    "https://video.test/watch/a/360p/video.m3u8?session_id=s":
      "#EXTM3U\n#EXTINF:6.000,\nvideo0.ts\n#EXTINF:5.433,\nvideo1.ts\n#EXT-X-ENDLIST\n",
  }
  vi.stubGlobal(
    "fetch",
    async (url: string) =>
      new Response(playlists[url] ?? "", { status: url in playlists ? 200 : 404 }),
  )

  try {
    expect(await playlistDurationMs("https://video.test/watch/a/playlist.m3u8")).toBe(11433)
  } finally {
    vi.unstubAllGlobals()
  }
})
