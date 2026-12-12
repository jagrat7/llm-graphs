import { encode } from "jpeg-js"
import { PNG } from "pngjs"
import { beforeEach, expect, it, vi } from "vitest"
import { z } from "zod"

import { useTestDatabase } from "../db/test-database"
import { submit } from "./discovery"
import { imageSize } from "./hn-posts"
import { blueskyView, fetch, network, xEmbed } from "./test-network"

vi.hoisted(() => {
  process.env.TYPESAFE_API_KEY = "test"
})
vi.mock("node:https", async () => {
  const { request } = await import("./test-network")
  return { request }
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

const magi = {
  id: "magi-2",
  name: "MAGI-2",
  vendor: null,
  releaseDate: "2026-11-01",
  makes: "video" as const,
}

const DID = "did:plc:artist"
const CLIP = "https://video.bsky.app/watch/did%3Aplc%3Aartist/bafkreiclip/thumbnail.jpg"
const TALL = "https://pbs.twimg.com/media/tall.jpg"
const TINY = "https://pbs.twimg.com/tweet_video_thumb/tiny.jpg"
const SITE = "https://stillwet.art/"

beforeEach(async () => {
  await useTestDatabase()
  network.reset()
  vi.stubGlobal("fetch", fetch)
  network.bluesky.set(
    `${DID}/3n3lxewjoa22x`,
    blueskyView(DID, "artist.bsky.social", "3n3lxewjoa22x", {
      thumb: CLIP,
      width: 1920,
      height: 1080,
    }),
  )
  network.sites.set(CLIP, { contentType: "image/jpeg", body: jpeg(1920, 1080) })
  network.x.set(
    "2059000000000000010",
    xEmbed("2059000000000000010", { likes: 20, preview: TALL, width: 335, height: 1584 }),
  )
  network.sites.set(TALL, { contentType: "image/jpeg", body: jpeg(335, 1584) })
  network.x.set(
    "2059000000000000011",
    xEmbed("2059000000000000011", { likes: 20, preview: TINY, width: 256, height: 256 }),
  )
  network.sites.set(TINY, { contentType: "image/jpeg", body: jpeg(256, 256) })
  network.hn.set("50200000", {
    objectID: "50200000",
    title: "Show HN: A film made with MAGI-2",
    url: SITE,
    author: "artist",
    created_at: "2026-12-01T00:00:00Z",
    points: 30,
    num_comments: 2,
  })
  network.sites.set(SITE, {
    contentType: "text/html",
    body: Buffer.from(`<meta property="og:image" content="${SITE}card.png">`),
  })
  network.sites.set(`${SITE}card.png`, { contentType: "image/png", body: png(2400, 1260) })
})

it("shows Jev each post's cover refitted to its limits, from the resize the site serves", async () => {
  const covers = [
    {
      what: "a Bluesky video's full-size cover",
      link: `https://bsky.app/profile/${DID}/post/3n3lxewjoa22x`,
      width: 1568,
      height: 882,
      from: CLIP,
    },
    {
      what: "a tall X image, from X's largest resize",
      link: "https://x.com/i/status/2059000000000000010",
      width: 332,
      height: 1568,
      from: `${TALL}?name=large`,
    },
    {
      what: "a tiny X cover, enlarged",
      link: "https://x.com/i/status/2059000000000000011",
      width: 280,
      height: 280,
      from: `${TINY}?name=large`,
    },
    {
      what: "a Hacker News site's large PNG preview",
      link: "https://news.ycombinator.com/item?id=50200000",
      width: 1568,
      height: 823,
      from: `${SITE}card.png`,
    },
  ]

  for (const { what, link, width, height, from } of covers) {
    const sent: Array<ReturnType<typeof imageSize>> = []
    network.requested.length = 0
    network.jev = (body) => {
      for (const asset of Object.values(requestSchema.parse(body).assets ?? {})) {
        sent.push(imageSize(Buffer.from(asset.data_base64, "base64")))
      }
      return {
        answers: {
          verdict: { choice: "output", probabilities: { output: 0.95 } },
          category: { choice: "video", probabilities: { video: 0.9 } },
          suitable: { noul: 0.2 },
          "m:magi-2": { noul: 0.9 },
        },
      }
    }

    const report = await submit([link], magi.id, [magi], { screen: true })

    expect(sent, what).toEqual([{ width, height, format: "jpeg" }])
    expect(report, what).toMatchObject({ screened: 1, accepted: [], errors: [] })
    expect(network.requested, what).toContain(from)
  }
})
