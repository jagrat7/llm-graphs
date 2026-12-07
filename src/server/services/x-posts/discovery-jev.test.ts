import { encode } from "jpeg-js"
import { expect, it, vi } from "vitest"
import { z } from "zod"

import { submit } from "./discovery"
import { imageSize } from "./hn-posts"

vi.hoisted(() => {
  process.env.TYPESAFE_API_KEY = "test"
})

const requestSchema = z.object({
  assets: z.record(z.string(), z.object({ data_base64: z.string() })).optional(),
})

const THUMBNAIL = "https://video.bsky.app/watch/did%3Aplc%3Aartist/bafkreiclip/thumbnail.jpg"

vi.mock("./x-posts", async (original) => ({
  ...(await original<typeof import("./x-posts")>()),
  loadLinkedPost: async (url: string) => ({
    source: "bluesky",
    id: url.split("/").at(-1),
    url,
    author: { name: "Artist", handle: "artist.bsky.social", avatarUrl: "" },
    text: "Tried MAGI-2 today",
    postedAt: "2026-12-01T00:00:00.000Z",
    likes: 20,
    media: [
      {
        kind: "video",
        previewUrl: THUMBNAIL,
        width: 1920,
        height: 1080,
        alt: null,
        videoUrl: null,
        durationMs: null,
      },
    ],
  }),
}))

it("shows Jev a Bluesky video's full-size cover, shrunk to fit, and drops what Jev finds unsuitable", async () => {
  const cover = encode(
    { width: 1920, height: 1080, data: new Uint8Array(1920 * 1080 * 4).fill(128) },
    80,
  ).data
  const sent: Array<{ width: number; height: number } | null> = []
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url === THUMBNAIL) return new Response(new Uint8Array(cover))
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
    const magi = {
      id: "magi-2",
      name: "MAGI-2",
      vendor: null,
      releaseDate: "2026-11-28",
      makes: "video" as const,
    }
    const report = await submit(
      ["https://bsky.app/profile/did:plc:artist/post/3n3lxewjoa22x"],
      magi.id,
      [magi],
    )

    expect(sent).toEqual([{ width: 1568, height: 882, format: "jpeg" }])
    expect(report).toMatchObject({ screened: 1, accepted: [], errors: [] })
  } finally {
    vi.unstubAllGlobals()
  }
})
