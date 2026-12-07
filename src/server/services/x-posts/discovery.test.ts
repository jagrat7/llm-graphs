import { beforeEach, expect, it, vi } from "vitest"

import { MemoryStore, SourceCache } from "../cache/cache"
import { useDatabase, type Database } from "../db/client"
import { blocks, posts, seenPosts } from "../db/schema"
import { useTestDatabase } from "../db/test-database"

import {
  discoveryStats,
  judge,
  listPosts,
  scheduledHnSearches,
  scheduledSearches,
  setBlocked,
  scheduledBlueskySearches,
  siblings,
  submit,
  toPostLink,
  type DiscoveryModel,
} from "./discovery"
import { XPostsService } from "./index"
import { forgetView } from "./view"

let cache = new SourceCache(new MemoryStore())
let db: Database

vi.mock("../cache/cache", async (original) => ({
  ...(await original<typeof import("../cache/cache")>()),
  sharedSourceCache: () => cache,
}))

beforeEach(async () => {
  cache = new SourceCache(new MemoryStore())
  forgetView()
  ;({ db } = await useTestDatabase())
})

/** A kept X post's row, loaded, as discovery stores it. */
function xRow(url: string, extra: Partial<typeof posts.$inferInsert> = {}) {
  const id = url.split("/").at(-1) ?? url
  return {
    id,
    source: "x",
    url,
    authorKey: /x\.com\/([^/]+)/.exec(url)?.[1]?.toLowerCase() ?? "i",
    model: "veo-3-1",
    modelName: "Veo 3.1",
    category: "video",
    alt: "",
    pOutput: 0.9,
    score: 10,
    foundAt: "2026-11-30T00:00:00.000Z",
    content: { source: "x", id, url },
    ...extra,
  }
}

vi.mock("./x-posts", async (original) => ({
  ...(await original<typeof import("./x-posts")>()),
  loadLinkedPost: async (url: string) => ({
    source: url.startsWith("https://bsky.app/") ? "bluesky" : "x",
    id: url.split("/").at(-1),
    url,
    author: {
      name: "Someone",
      handle: /profile\/([^/]+)/.exec(url)?.[1] ?? "someone",
      avatarUrl: "",
    },
    text: url.endsWith("/2059000000000000005")
      ? "こんばんは、MAGI-2が好評ですね。 #giantess #ジオラマ破壊 #AI"
      : "",
    postedAt: "2026-11-20T00:00:00.000Z",
    likes: 2,
    media: [
      {
        kind: "video",
        previewUrl: "",
        width: 1280,
        height: 720,
        alt: null,
        videoUrl: null,
        durationMs: null,
      },
    ],
  }),
}))

vi.mock("./hn-posts", async (original) => ({
  ...(await original<typeof import("./hn-posts")>()),
  loadHnPost: async (url: string) => ({
    source: "hn",
    id: `hn:${url.split("=")[1]}`,
    url,
    site: "https://stillwet.art/",
    title: "Giving Opus 5.5 a simulated paint canvas",
    text: "",
    author: "Alstonite",
    postedAt: "2026-11-20T00:00:00.000Z",
    points: 3,
    comments: 0,
    // Like 50137820, "500 clocks": a story whose site has no preview image.
    cover: url.endsWith("=50137820")
      ? null
      : { url: "https://stillwet.art/card.jpg", width: 1200, height: 630, alt: null },
  }),
}))

const NOW = Date.parse("2026-11-26T06:00:00.000Z")

function model(id: string, name: string, releaseDate: string, extra: Partial<DiscoveryModel> = {}) {
  return { id, name, vendor: "openai", releaseDate, makes: null, ...extra }
}

const astra = model("gpt-6-2-astra", "GPT-6.2 Astra", "2026-11-17")
const oldAstra = model("gpt-6-astra", "GPT-6 Astra", "2026-09-22")

it("searches new models daily, recent ones weekly, and old ones never", () => {
  const models = [
    astra,
    model("weekly-due", "Weekly Due", "2026-10-15"),
    model("weekly-not-due", "Weekly Off", "2026-10-16"),
    model("too-old", "Too Old", "2026-05-01"),
    model("undated", "Undated", ""),
  ]

  const queried = new Set(scheduledSearches(models, NOW).map((search) => search.model.id))
  expect(queried).toEqual(new Set(["gpt-6-2-astra", "weekly-due"]))
  expect(scheduledSearches(models, NOW)[0].query).toBe('"GPT-6.2 Astra" one-shot')
  expect(scheduledSearches(models, NOW).map((search) => search.query)).toContain(
    '"GPT-6.2 Astra" ("built with" OR "made with")',
  )
})

it("searches Bluesky once per due model, from the day before its release", () => {
  const models = [astra, model("too-old", "Too Old", "2026-05-01")]

  expect(scheduledBlueskySearches(models, NOW)).toEqual([
    { model: astra, query: '"GPT-6.2 Astra"', since: "2026-11-16T00:00:00.000Z" },
  ])
})

it("stays inside the free search allowance however many models are new", () => {
  const many = Array.from({ length: 20 }, (_, index) =>
    model(`m${index}`, `Model ${index}`, "2026-11-20"),
  )
  expect(scheduledSearches(many, NOW)).toHaveLength(15)
})

it("weighs a model against its own lab's recent versions only", () => {
  const others = [
    oldAstra,
    model("gpt-4", "GPT-4", "2023-03-14"),
    model("gemini-4-carbon", "Gemini 4 Carbon", "2026-11-10", { vendor: "google" }),
  ]
  expect(siblings(astra, [astra, ...others]).map((other) => other.id)).toEqual(["gpt-6-astra"])
})

const sure = {
  verdict: "output",
  pOutput: 0.97,
  pSuitable: 0.9,
  categories: { image: 0.6, coding: 0.3, agents: 0.1 },
  credited: { "gpt-6-2-astra": 0.4, "gpt-6-astra": 0.1 },
}

const creditedTo = (credited: DiscoveryModel) => ({ ...sure, credited: { [credited.id]: 0.9 } })

it("keeps a sure output under the searched model, never filing a text model as image", () => {
  expect(judge(sure, astra, [oldAstra])).toEqual({ model: astra, category: "coding" })
})

it("moves a post to the version it really shows", () => {
  const older = { ...sure, credited: { "gpt-6-2-astra": 0.14, "gpt-6-astra": 0.32 } }
  expect(judge(older, astra, [oldAstra])?.model.id).toBe("gpt-6-astra")
})

it("files an image model's output as image", () => {
  const banana = model("nano-banana-2-1", "Nano Banana 2.1", "2026-10-01", { makes: "image" })
  expect(judge(creditedTo(banana), banana, [])?.category).toBe("image")
})

it("files a video model's output as video", () => {
  const veo = model("veo-3-1", "Veo 3.1", "2026-10-01", { makes: "video" })
  expect(judge(creditedTo(veo), veo, [])?.category).toBe("video")
})

it("never files a text model's output as video", () => {
  const clip = { ...sure, categories: { video: 0.7, coding: 0.3 } }
  expect(judge(clip, astra, [])?.category).toBe("coding")
})

it("files a text-to-speech model's output as text to speech", () => {
  const octave = model("hume-octave-2", "Hume Octave 2", "2026-10-01", { makes: "text-to-speech" })
  expect(judge(creditedTo(octave), octave, [])?.category).toBe("text-to-speech")
})

it("files a voice model's output as speech to speech", () => {
  const voice = model("gpt-realtime-2-1", "GPT-Realtime-2.1", "2026-10-01", {
    makes: "speech-to-speech",
  })
  expect(judge(creditedTo(voice), voice, [])?.category).toBe("speech-to-speech")
})

it("files a transcription model's output as speech to text", () => {
  const scribe = model("scribe-v3", "Scribe v3", "2026-11-10", { makes: "speech-to-text" })
  expect(judge(creditedTo(scribe), scribe, [])?.category).toBe("speech-to-text")
})

it("keeps the searched model when another version only edges it", () => {
  const close = { ...sure, credited: { "gpt-6-2-astra": 0.2, "gpt-6-astra": 0.25 } }
  expect(judge(close, astra, [oldAstra])?.model.id).toBe("gpt-6-2-astra")
})

it("drops a post that doesn't credit the model it was found for", () => {
  const magi = model("magi-2", "MAGI-2", "2026-11-28", { makes: "video" })
  const filmClip = { ...sure, pOutput: 0.78, credited: { "magi-2": 0.02 } }
  expect(judge(filmClip, magi, [])).toBeNull()
})

it("moves a post to the only version it credits, however narrow the lead", () => {
  const onlyOlder = { ...sure, credited: { "gpt-6-2-astra": 0.05, "gpt-6-astra": 0.12 } }
  expect(judge(onlyOlder, astra, [oldAstra])?.model.id).toBe("gpt-6-astra")
})

it("drops a post that credits neither the model nor its versions", () => {
  expect(
    judge({ ...sure, credited: { "gpt-6-2-astra": 0.05, "gpt-6-astra": 0.08 } }, astra, [oldAstra]),
  ).toBeNull()
})

it("drops anything it isn't sure of", () => {
  expect(judge({ ...sure, pOutput: 0.6 }, astra, [])).toBeNull()
  expect(judge({ ...sure, verdict: "pointer" }, astra, [])).toBeNull()
  expect(judge({ ...sure, pSuitable: 0.4 }, astra, [])).toBeNull()
  expect(judge({ ...sure, pOutput: 0.75 }, astra, [])).not.toBeNull()
})

it("reads a post link from an X post id or any form of X or Bluesky post link", () => {
  const onX = "https://x.com/i/status/2059000000000000001"
  expect(toPostLink("2059000000000000001")).toBe(onX)
  expect(toPostLink(" https://x.com/someone/status/2059000000000000001?s=20 ")).toBe(onX)
  expect(toPostLink("twitter.com/someone/status/2059000000000000001/photo/1")).toBe(onX)
  expect(toPostLink("https://x.com/someone")).toBeNull()
  expect(toPostLink("https://bsky.app/profile/Theo.io/post/3n3kgrlewxc2a?ref=1")).toBe(
    "https://bsky.app/profile/theo.io/post/3n3kgrlewxc2a",
  )
  expect(toPostLink("https://bsky.app/profile/theo.io")).toBeNull()
})

it("reads a Hacker News story from its discussion link, apart from any X post", () => {
  const hn = "https://news.ycombinator.com/item?id=49928566"
  expect(toPostLink("https://news.ycombinator.com/item?id=49928566")).toBe(hn)
  expect(toPostLink("news.ycombinator.com/item?id=49928566#comments")).toBe(hn)
  expect(toPostLink("https://news.ycombinator.com/user?id=pg")).toBeNull()
})

it("searches Hacker News for every due model, under its short name too", () => {
  const opus = model("claude-opus-5-5", "Claude Opus 5.5", "2026-11-20", { vendor: "anthropic" })
  expect(scheduledHnSearches([opus, astra], NOW).map((search) => search.query)).toEqual([
    '"Claude Opus 5.5"',
    '"Opus 5.5"',
    '"GPT-6.2 Astra"',
  ])
})

it("blocks and unblocks posts and authors", async () => {
  await setBlocked({ post: "https://x.com/someone/status/2059000000000000001" }, true)
  await setBlocked({ author: "@Spammer" }, true)
  expect(await discoveryStats()).toMatchObject({
    blockedPosts: ["2059000000000000001"],
    blockedAuthors: ["spammer"],
  })

  await setBlocked({ author: "spammer" }, false)
  expect((await discoveryStats()).blockedAuthors).toEqual([])
  await setBlocked({ post: "https://bsky.app/profile/theo.io/post/3n3kgrlewxc2a" }, true)
  expect((await discoveryStats()).blockedPosts).toContain("3n3kgrlewxc2a")
  await expect(setBlocked({ post: "not a post" }, true)).rejects.toThrow("Not a post id or link")
})

it("blocks a Bluesky handle's DID with it, since kept Bluesky posts link by DID", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ did: "did:plc:artist" }))
  try {
    await setBlocked({ author: "@Artist.bsky.social" }, true)
    expect((await discoveryStats()).blockedAuthors).toEqual(
      expect.arrayContaining(["artist.bsky.social", "did:plc:artist"]),
    )
    await setBlocked({ author: "artist.bsky.social" }, false)
    expect((await discoveryStats()).blockedAuthors).not.toContain("did:plc:artist")

    await setBlocked({ author: "@Artist.bsky.social" }, true)
    vi.stubGlobal("fetch", async () => new Response("", { status: 400 }))
    await setBlocked({ author: "artist.bsky.social" }, false)
    expect((await discoveryStats()).blockedAuthors).toEqual(["did:plc:artist"])
    await setBlocked({ author: "did:plc:artist" }, false)
    expect((await discoveryStats()).blockedAuthors).toEqual([])
  } finally {
    vi.unstubAllGlobals()
  }
})

it("keeps a post filed under a category it doesn't know, and the blocklists, through a write", async () => {
  const known = xRow("https://x.com/someone/status/2059000000000000002")
  // A newer build filed this under a category this one doesn't know.
  const newer = xRow("https://x.com/someone/status/2059000000000000003", { category: "music" })
  await db.insert(posts).values([known, newer])
  await db.insert(blocks).values({ kind: "author", key: "kept" })

  await setBlocked({ author: "another" }, true)

  expect(await discoveryStats()).toMatchObject({ kept: 1, blockedAuthors: ["kept", "another"] })
  const stored = await db.select({ url: posts.url }).from(posts).orderBy(posts.url)
  expect(stored.map((post) => post.url)).toEqual([known.url, newer.url])
})

it("keeps a post an agent checked without Jev or the like minimum, even one Jev turned down", async () => {
  const id = "2059000000000000004"
  const veo = model("veo-3-1", "Veo 3.1", "2026-10-01", { makes: "video" })
  await db.insert(seenPosts).values({ id, filters: 5 })

  // No TYPESAFE_API_KEY here, so asking Jev would throw.
  const report = await submit([id], veo.id, [veo], { checked: true })
  expect(report).toMatchObject({ alreadySeen: 0, screened: 1 })
  expect(report.accepted).toMatchObject([{ model: "veo-3-1", category: "video", pOutput: 1 }])

  await expect(submit([id], astra.id, [astra], { checked: true })).rejects.toThrow(
    "Give a category",
  )
})

it("skips Bluesky bots that repost X", async () => {
  const veo = model("veo-3-1", "Veo 3.1", "2026-10-01", { makes: "video" })
  const mirror = "https://bsky.app/profile/someone.xmirror.bot/post/3n3kgrlewxc2b"
  const person = "https://bsky.app/profile/someone.bsky.social/post/3n3kgrlewxc2c"

  const report = await submit([mirror, person], veo.id, [veo], { checked: true })
  expect(report.accepted.map((post) => post.url)).toEqual([person])
})

it("keeps a checked Hacker News story by its points, with its content, and shows it", async () => {
  const link = "https://news.ycombinator.com/item?id=49928566"

  const report = await submit([link], astra.id, [astra], { checked: true, category: "coding" })
  expect(report.accepted).toEqual([
    expect.objectContaining({ url: link, source: "hn", author: "Alstonite", points: 3 }),
  ])
  expect(await db.select().from(posts)).toMatchObject([
    {
      id: "hn:49928566",
      source: "hn",
      authorKey: "hn:alstonite",
      score: 3,
      content: { id: "hn:49928566", title: "Giving Opus 5.5 a simulated paint canvas" },
    },
  ])
  expect(await XPostsService.examples()).toMatchObject({
    groups: [{ label: astra.name, category: "coding", posts: ["hn:49928566"] }],
    posts: [{ id: "hn:49928566" }],
  })

  expect((await listPosts({})).posts).toMatchObject([{ url: link, shown: true }])
  await setBlocked({ author: "hn:alstonite" }, true)
  expect((await listPosts({})).posts).toMatchObject([{ url: link, shown: false, blocked: true }])
  expect(await XPostsService.examples()).toMatchObject({ groups: [], posts: [] })
  await setBlocked({ author: "hn:alstonite" }, false)
  await setBlocked({ post: link }, true)
  expect(await discoveryStats()).toMatchObject({ blockedPosts: ["hn:49928566"], shown: 0 })
})

it("skips a Hacker News story whose site has no preview image, checked or not", async () => {
  const report = await submit(
    ["https://news.ycombinator.com/item?id=50137820"],
    astra.id,
    [astra],
    {
      checked: true,
      category: "coding",
    },
  )
  expect(report).toMatchObject({ candidates: 1, screened: 0, accepted: [] })
})

it("skips a fetish post, even one an agent checked", async () => {
  const magi = model("magi-2", "MAGI-2", "2026-11-01", { makes: "video" })
  const fetish = "https://x.com/i/status/2059000000000000005"
  const fine = "https://x.com/i/status/2059000000000000006"

  const report = await submit([fetish, fine], magi.id, [magi], { checked: true })
  expect(report.accepted.map((post) => post.url)).toEqual([fine])
})

it("saves a few of a model's places for its best posts off X, whatever their likes", async () => {
  const stored = { model: astra.id, modelName: astra.name, category: "coding", pOutput: 1 }
  const xPosts = Array.from({ length: 30 }, (_, index) =>
    xRow(`https://x.com/maker${index}/status/20590000000000${String(index).padStart(5, "0")}`, {
      ...stored,
      score: 1_000 - index,
    }),
  )
  const offX = [
    {
      id: "hn:50681407",
      url: "https://news.ycombinator.com/item?id=50681407",
      source: "hn",
      authorKey: "hn:a",
      score: 32,
    },
    {
      id: "hn:50681408",
      url: "https://news.ycombinator.com/item?id=50681408",
      source: "hn",
      authorKey: "hn:b",
      score: 12,
    },
    {
      id: "3n3kgrlewxc2d",
      url: "https://bsky.app/profile/c.bsky.social/post/3n3kgrlewxc2d",
      source: "bluesky",
      authorKey: "c.bsky.social",
      score: 20,
    },
    {
      id: "3n3kgrlewxc2e",
      url: "https://bsky.app/profile/d.bsky.social/post/3n3kgrlewxc2e",
      source: "bluesky",
      authorKey: "d.bsky.social",
      score: 6,
    },
  ].map((post) => ({ ...xRow(post.url, stored), ...post }))
  await db.insert(posts).values([...xPosts, ...offX])

  const shown = (await listPosts({ limit: 100 })).posts.filter((post) => post.shown)
  expect(shown).toHaveLength(24)
  expect(
    shown.filter((post) => !post.url.startsWith("https://x.com/")).map((post) => post.url),
  ).toEqual([offX[0].url, offX[2].url, offX[1].url])
  expect(shown.filter((post) => post.url.startsWith("https://x.com/"))).toEqual(
    xPosts.slice(0, 21).map((post) => expect.objectContaining({ url: post.url })),
  )
})

it("reads nothing kept without a database, and refuses to change anything", async () => {
  useDatabase(null)

  expect(await discoveryStats()).toMatchObject({ kept: 0, shown: 0, seen: 0, runs: [] })
  expect(await listPosts({})).toEqual({ total: 0, posts: [] })
  await expect(setBlocked({ author: "spammer" }, true)).rejects.toThrow("DATABASE_URL isn't set")
})
