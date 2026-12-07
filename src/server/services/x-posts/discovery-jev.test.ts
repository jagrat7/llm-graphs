import { encode } from "jpeg-js"
import { PNG } from "pngjs"
import { fc, it } from "@fast-check/vitest"
import { beforeEach, describe, expect, vi } from "vitest"
import { z } from "zod"

import { useTestDatabase } from "../db/test-database"
import { submit } from "./discovery"
import { fitImage } from "./fit-image"
import { imageSize } from "./hn-posts"

vi.hoisted(() => {
  process.env.TYPESAFE_API_KEY = "test"
})

const requestSchema = z.object({
  assets: z.record(z.string(), z.object({ data_base64: z.string() })).optional(),
})

const jpeg = (width: number, height: number) =>
  Buffer.from(
    encode({ width, height, data: new Uint8Array(width * height * 4).fill(128) }, 80).data,
  )

function png(width: number, height: number) {
  const image = new PNG({ width, height })
  image.data.fill(200)
  return PNG.sync.write(image)
}

/** Each post's cover: where the site serves it, its size as the post reports it, and the bytes served. */
const COVERS = {
  "https://bsky.app/profile/did:plc:artist/post/3n3lxewjoa22x": {
    previewUrl: "https://video.bsky.app/watch/did%3Aplc%3Aartist/bafkreiclip/thumbnail.jpg",
    width: 1920,
    height: 1080,
    served: jpeg(1920, 1080),
  },
  "https://x.com/i/status/2059000000000000010": {
    previewUrl: "https://pbs.twimg.com/media/tall.jpg",
    width: 335,
    height: 1584,
    served: jpeg(335, 1584),
  },
  "https://x.com/i/status/2059000000000000011": {
    previewUrl: "https://pbs.twimg.com/tweet_video_thumb/tiny.jpg",
    width: 256,
    height: 256,
    served: jpeg(256, 256),
  },
}
const SITE_IMAGE = { url: "https://stillwet.art/card.png", served: png(2400, 1260) }

vi.mock("./x-posts", async (original) => ({
  ...(await original<typeof import("./x-posts")>()),
  loadLinkedPost: async (url: keyof typeof COVERS) => ({
    source: url.startsWith("https://bsky.app/") ? "bluesky" : "x",
    id: url.split("/").at(-1),
    url,
    author: { name: "Artist", handle: "artist", avatarUrl: "" },
    text: "Tried MAGI-2 today",
    postedAt: "2026-12-01T00:00:00.000Z",
    likes: 20,
    media: [{ kind: "photo", alt: null, videoUrl: null, durationMs: null, ...COVERS[url] }],
  }),
}))

vi.mock("./hn-posts", async (original) => ({
  ...(await original<typeof import("./hn-posts")>()),
  loadHnPost: async (url: string) => ({
    source: "hn",
    id: `hn:${url.split("=")[1]}`,
    url,
    site: "https://stillwet.art/",
    title: "Show HN: A film made with MAGI-2",
    text: "",
    author: "artist",
    postedAt: "2026-12-01T00:00:00.000Z",
    points: 30,
    comments: 2,
    cover: { url: SITE_IMAGE.url, width: 2400, height: 1260, alt: null },
  }),
}))

vi.mock("./public-fetch", async (original) => ({
  ...(await original<typeof import("./public-fetch")>()),
  fetchPublic: async (url: string) => ({ url, contentType: "image/png", body: SITE_IMAGE.served }),
}))

const magi = {
  id: "magi-2",
  name: "MAGI-2",
  vendor: null,
  releaseDate: "2026-11-28",
  makes: "video" as const,
}

const LIMITS = { minSide: 10, maxSide: 40 }

it.prop(
  [
    fc.integer({ min: 1, max: 120 }),
    fc.integer({ min: 1, max: 120 }),
    fc.constantFrom("png", "jpeg"),
  ],
  { numRuns: 40 },
)(
  "fits any image within the sides it's given at one scale of its own, refusing only a shape no scale fits",
  (width, height, format) => {
    const bytes = format === "png" ? png(width, height) : jpeg(width, height)
    const fitted = fitImage(bytes, { format, width, height }, LIMITS)
    const [shortest, longest] = [Math.min(width, height), Math.max(width, height)]

    if (fitted == null) {
      expect(LIMITS.minSide / shortest).toBeGreaterThan(LIMITS.maxSide / longest)
      return
    }
    const size = imageSize(Buffer.from(fitted))
    if (!size) throw new Error("fitImage wrote an image it can't read")
    for (const side of [size.width, size.height]) {
      expect(side).toBeGreaterThanOrEqual(LIMITS.minSide)
      expect(side).toBeLessThanOrEqual(LIMITS.maxSide)
    }
    const lowest = Math.max((size.width - 0.5) / width, (size.height - 0.5) / height)
    const highest = Math.min((size.width + 0.5) / width, (size.height + 0.5) / height)
    expect(lowest).toBeLessThanOrEqual(highest)
  },
)

describe("through a screening", () => {
  beforeEach(async () => {
    await useTestDatabase()
  })

  it.each([
    ["a Bluesky video's full-size cover", Object.keys(COVERS)[0], 1568, 882],
    ["a tall X image, from X's largest resize", Object.keys(COVERS)[1], 332, 1568],
    ["a tiny X cover, enlarged", Object.keys(COVERS)[2], 280, 280],
    [
      "a Hacker News site's large PNG preview",
      "https://news.ycombinator.com/item?id=50200000",
      1568,
      823,
    ],
  ])("shows Jev %s, refitted to its limits", async (_, link, width, height) => {
    const fetched: Array<string> = []
    const sent: Array<ReturnType<typeof imageSize>> = []
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const cover = Object.values(COVERS).find((entry) => url.startsWith(entry.previewUrl))
      if (cover) {
        fetched.push(url)
        return new Response(new Uint8Array(cover.served))
      }
      const { assets } = requestSchema.parse(
        JSON.parse(typeof init?.body === "string" ? init.body : "{}"),
      )
      for (const asset of Object.values(assets ?? {})) {
        sent.push(imageSize(Buffer.from(asset.data_base64, "base64")))
      }
      return Response.json({
        answers: {
          verdict: { choice: "output", probabilities: { output: 0.95 } },
          category: { choice: "video", probabilities: { video: 0.9 } },
          suitable: { noul: 0.2 },
          "m:magi-2": { noul: 0.9 },
        },
      })
    })

    try {
      const report = await submit([link], magi.id, [magi])

      expect(sent).toEqual([{ width, height, format: "jpeg" }])
      expect(report).toMatchObject({ screened: 1, accepted: [], errors: [] })
      if (link === Object.keys(COVERS)[1]) {
        expect(fetched).toEqual(["https://pbs.twimg.com/media/tall.jpg?name=large"])
      }
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
