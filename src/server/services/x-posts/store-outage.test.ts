import { beforeEach, expect, it, vi } from "vitest"

import { SourceCache } from "../cache/cache"
import { CountingStore } from "../cache/counting-store"
import { GraphPinsService } from "../graph-pins"
import { discoveryStats, setBlocked } from "./discovery"
import { XPostsService } from "./index"

const STATE_KEY = "llm-scores:x-posts:discovered:v1"
const clock = { now: 0 }
const store = new CountingStore(() => clock.now)
const cache = new SourceCache(store, () => clock.now)

vi.mock("#/env", () => ({ env: {} }))
vi.mock("../cache/cache", async (original) => ({
  ...(await original<typeof import("../cache/cache")>()),
  sharedSourceCache: () => cache,
}))

const post = {
  url: "https://x.com/someone/status/2059000000000000001",
  alt: "A clip",
  model: "veo-3-1",
  modelName: "Veo 3.1",
  category: "video",
  likes: 10,
  pOutput: 0.9,
  foundAt: "2026-11-30T00:00:00.000Z",
}
const record = { posts: [post], seen: ["1"], blockedPosts: [], blockedAuthors: ["kept"], runs: [] }

beforeEach(async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {})
  store.unreachable = false
  clock.now += 60 * 60 * 1000
  await store.set(STATE_KEY, structuredClone(record))
  store.reset()
})

it("refuses to change the discovered posts when it can't read them, and writes nothing", async () => {
  store.unreachable = true
  await expect(setBlocked({ author: "another" }, true)).rejects.toThrow("couldn't read")
  await expect(discoveryStats()).rejects.toThrow("couldn't read")

  store.unreachable = false
  expect(store.valueWrites).toEqual([])
  expect(await discoveryStats()).toMatchObject({ kept: 1, blockedAuthors: ["kept"] })
})

it("refuses to save over a record it can't make sense of", async () => {
  await store.set(STATE_KEY, { posts: "not a list" })
  store.reset()

  await expect(setBlocked({ author: "another" }, true)).rejects.toThrow("isn't in a shape")
  expect(store.valueWrites).toEqual([])
})

it("says the examples aren't loading, not that there are none, when it starts with the store unreachable", async () => {
  store.unreachable = true

  expect(await XPostsService.examples()).toBeNull()
})

it("keeps showing the examples it has, and the pins it last read, through an outage", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Promise.reject(new Error("offline"))),
  )
  await store.set(STATE_KEY, { ...record, posts: [] })
  await GraphPinsService.set("video", ["veo-3-1"])
  const shown = await XPostsService.examples()
  expect(shown).toEqual({ groups: [], posts: [], dropped: [] })

  store.unreachable = true
  store.reset()
  for (let request = 0; request < 600; request++) {
    clock.now += 1_000
    expect(await XPostsService.examples()).toBe(shown)
    expect(await GraphPinsService.read()).toEqual({ video: ["veo-3-1"] })
  }
  expect(store.commands).toBeLessThan(10)
  vi.unstubAllGlobals()
})

it("serves a page's examples and pins from memory, with one small read every few seconds", async () => {
  await store.set(STATE_KEY, { ...record, posts: [] })
  await GraphPinsService.set("video", ["veo-3-1"])
  await XPostsService.examples()
  await GraphPinsService.read()

  store.reset()
  for (let request = 0; request < 600; request++) {
    clock.now += 100
    await XPostsService.examples()
    await GraphPinsService.read()
  }

  expect(store.valueReads).toEqual([])
  expect(store.hashReads.filter((key) => key !== "llm-scores:sources")).toEqual([])
  expect(store.commands).toBe(60_000 / 5_000)
})
