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

const cid = fc.stringMatching(/^baf[a-z2-7]{8}$/)

it.prop([
  did,
  rkey,
  fc.record({
    handle: fc.constantFrom("theo.io", "atelier-fan.com"),
    displayName: fc.option(fc.constantFrom("Theo Sanderson", "  Theo  ", "", "   ")),
    avatar: fc.option(cid),
    text: fc.string(),
    likeCount: fc.option(fc.nat(), { nil: undefined }),
    createdAt: fc.oneof(
      fc.date({ min: new Date("2023-01-01"), max: new Date("2027-01-01"), noInvalidDate: true }),
      fc.constant("not a date"),
    ),
  }),
])(
  "reads a post at any AT URI as a card's post, linked by its author's DID, which reads back as that post",
  (author, key, { handle, displayName, avatar, text, likeCount, createdAt }) => {
    const post = readBlueskyPost({
      uri: `at://${author}/app.bsky.feed.post/${key}`,
      author: {
        did: author,
        handle,
        ...(displayName == null ? {} : { displayName }),
        ...(avatar == null
          ? {}
          : { avatar: `https://cdn.bsky.app/img/avatar/plain/${author}/${avatar}` }),
      },
      record: {
        text,
        createdAt: typeof createdAt === "string" ? createdAt : createdAt.toISOString(),
      },
      indexedAt: "2026-11-30T19:12:00.000Z",
      ...(likeCount == null ? {} : { likeCount }),
    })

    expect(post).toMatchObject({
      source: "bluesky",
      id: key,
      url: blueskyLink({ actor: author, rkey: key }),
      author: {
        name: displayName?.trim() || handle,
        handle,
        avatarUrl:
          avatar == null
            ? ""
            : `https://cdn.bsky.app/img/avatar_thumbnail/plain/${author}/${avatar}`,
      },
      text: text.trim(),
      postedAt:
        typeof createdAt === "string" ? "2026-11-30T19:12:00.000Z" : createdAt.toISOString(),
      likes: likeCount ?? 0,
      quote: null,
    })
    expect(blueskyPostRef(post.url)).toEqual({ actor: author, rkey: key })
  },
)

const aspect = fc.option(
  fc.record({
    width: fc.integer({ min: 1, max: 4000 }),
    height: fc.integer({ min: 1, max: 4000 }),
  }),
  { nil: undefined },
)
const piece = fc.record({
  kind: fc.constantFrom("photo", "video", "gif", "new"),
  aspectRatio: aspect,
  alt: fc.constantFrom("", "  ", "Prunes", " A clip "),
})

/** A piece of media as the AppView describes it inside an embed, and the card media it reads as. */
function described(
  {
    kind,
    aspectRatio,
    alt,
  }: { kind: string; aspectRatio?: { width: number; height: number }; alt: string },
  index: number,
  inImagesEmbed = false,
): { raw: unknown; media: Array<Record<string, unknown>> } {
  const size = aspectRatio ?? { width: 1000, height: 1000 }
  const shared = { alt, ...(aspectRatio ? { aspectRatio } : {}) }
  if (kind === "new")
    return { raw: { $type: "app.bsky.embed.gallery#viewSomethingNew" }, media: [] }
  if (kind === "photo") {
    const previewUrl = `${CDN}/${index}`
    return {
      raw: inImagesEmbed
        ? { thumb: previewUrl, fullsize: "", ...shared }
        : {
            $type: "app.bsky.embed.gallery#viewImage",
            thumbnail: previewUrl,
            fullsize: "",
            ...shared,
          },
      media: [
        { kind, previewUrl, ...size, alt: alt.trim() || null, videoUrl: null, durationMs: null },
      ],
    }
  }
  const watch = `https://video.bsky.app/watch/${index}`
  return {
    raw: {
      $type: "app.bsky.embed.video#view",
      playlist: `${watch}/playlist.m3u8`,
      thumbnail: `${watch}/thumbnail.jpg`,
      presentation: kind === "gif" ? "gif" : "default",
      ...shared,
    },
    media: [
      {
        kind,
        previewUrl: `${watch}/thumbnail.jpg`,
        ...size,
        alt: alt.trim() || null,
        videoUrl: `${watch}/playlist.m3u8`,
        durationMs: null,
      },
    ],
  }
}

const imagesEmbed = (
  pieces: ReadonlyArray<{ aspectRatio?: { width: number; height: number }; alt: string }>,
) => {
  const read = pieces.map((each, index) => described({ ...each, kind: "photo" }, index, true))
  return {
    raw: { $type: "app.bsky.embed.images#view", images: read.map(({ raw }) => raw) },
    media: read.flatMap(({ media }) => media),
  }
}

it.prop([
  fc.constantFrom("images", "gallery", "video"),
  fc.array(piece, { minLength: 1, maxLength: 4 }),
])(
  "reads images, gallery items and videos at their sizes, square without an aspect ratio, skipping kinds it doesn't know",
  (container, pieces) => {
    const embed =
      container === "images"
        ? imagesEmbed(pieces)
        : container === "video"
          ? described({ ...pieces[0], kind: pieces[0].kind === "gif" ? "gif" : "video" }, 0)
          : (() => {
              const read = pieces.map((each, index) => described(each, index))
              return {
                raw: { $type: "app.bsky.embed.gallery#view", items: read.map(({ raw }) => raw) },
                media: read.flatMap(({ media }) => media),
              }
            })()

    expect(readBlueskyPost(view(embed.raw)).media).toEqual(embed.media)
  },
)

const QUOTED_DID = "did:plc:nwjv7rjo5463pko3ndjvngjk"
const QUOTED_KEY = "3n3ds5aj4g22d"
const photos = fc.array(fc.record({ aspectRatio: aspect, alt: fc.constant("") }), { maxLength: 2 })

it.prop([
  photos,
  fc.option(
    fc.record({
      media: photos,
      nested: fc.boolean(),
      displayName: fc.option(fc.constantFrom("Atelier", " ")),
    }),
  ),
])(
  "reads a quoted post apart from the post's own media, leading with the quote's when the post has none",
  (own, quote) => {
    const ownEmbed = imagesEmbed(own)
    const quotedEmbed = imagesEmbed(quote?.media ?? [])
    const record =
      quote == null
        ? { $type: "app.bsky.embed.record#viewNotFound", uri: "at://x", notFound: true }
        : {
            ...quoted,
            author: {
              did: QUOTED_DID,
              handle: "atelier-fan.com",
              ...(quote.displayName == null ? {} : { displayName: quote.displayName }),
            },
            embeds:
              quote.media.length === 0
                ? []
                : [
                    quote.nested
                      ? {
                          $type: "app.bsky.embed.recordWithMedia#view",
                          record: {
                            $type: "app.bsky.embed.record#view",
                            record: { uri: "at://carol" },
                          },
                          media: quotedEmbed.raw,
                        }
                      : quotedEmbed.raw,
                  ],
          }
    const post = readBlueskyPost(
      view(
        own.length === 0
          ? { $type: "app.bsky.embed.record#view", record }
          : {
              $type: "app.bsky.embed.recordWithMedia#view",
              record: { $type: "app.bsky.embed.record#view", record },
              media: ownEmbed.raw,
            },
      ),
    )

    expect(post.media).toEqual(ownEmbed.media)
    if (quote == null) expect(post.quote).toBeNull()
    else {
      expect(post.quote).toMatchObject({
        url: blueskyLink({ actor: QUOTED_DID, rkey: QUOTED_KEY }),
        author: { name: quote.displayName?.trim() || "atelier-fan.com", avatarUrl: "" },
        likes: 36,
        media: quotedEmbed.media,
      })
    }
    expect(leadMedia(post)).toEqual(own.length > 0 ? ownEmbed.media : quotedEmbed.media)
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
