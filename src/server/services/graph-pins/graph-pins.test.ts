import { beforeEach, expect, it, vi } from "vitest"

import { MemoryStore, SourceCache } from "../cache/cache"
import { useDatabase } from "../db/client"
import { graphPins } from "../db/schema"
import { useTestDatabase } from "../db/test-database"

import { GraphPinsService } from "./index"

let cache = new SourceCache(new MemoryStore())

vi.mock("../cache/cache", async (original) => ({
  ...(await original<typeof import("../cache/cache")>()),
  sharedSourceCache: () => cache,
}))

beforeEach(() => {
  cache = new SourceCache(new MemoryStore())
  useDatabase(null)
})

it("replaces one tab's pins and keeps the others", async () => {
  await GraphPinsService.set("video", ["seedance-2-5"])
  await GraphPinsService.set("image", ["seedream-5-0"])

  expect(await GraphPinsService.set("video", ["seedance-2-0", "veo-3-1"])).toEqual({
    video: ["seedance-2-0", "veo-3-1"],
    image: ["seedream-5-0"],
  })
})

it("keeps both of two tabs pinned at the same time", async () => {
  await Promise.all([
    GraphPinsService.set("video", ["seedance-2-5"]),
    GraphPinsService.set("image", ["seedream-5-0"]),
  ])

  expect(await GraphPinsService.read()).toMatchObject({
    video: ["seedance-2-5"],
    image: ["seedream-5-0"],
  })
})

it("hands a tab back to the code's pins on null, and keeps an empty list as no pins", async () => {
  await GraphPinsService.set("video", ["seedance-2-5"])
  await GraphPinsService.set("image", [])

  expect(await GraphPinsService.set("video", null)).toEqual({ image: [] })
})

it("leaves a tab whose pins it can't read to the code, and reads the rest", async () => {
  await GraphPinsService.set("image", ["seedream-5-0"])
  await cache.writeSharedHashField("llm-scores:graph-pins:v1", "video", "seedance")

  expect(await GraphPinsService.read()).toEqual({ image: ["seedream-5-0"] })
})

it("keeps the pins in Neon too, where they outlive Redis", async () => {
  const { db } = await useTestDatabase()
  await GraphPinsService.set("video", ["seedance-2-5"])
  await GraphPinsService.set("image", ["seedream-5-0"])
  await GraphPinsService.set("image", null)

  expect(await db.select().from(graphPins)).toEqual([{ tab: "video", models: ["seedance-2-5"] }])
})

it("puts the pins back from Neon once, when Redis lost them", async () => {
  const { db } = await useTestDatabase()
  await db.insert(graphPins).values([
    { tab: "video", models: ["seedance-2-5"] },
    { tab: "image", models: ["seedream-5-0"] },
  ])
  await cache.writeSharedHashField("llm-scores:graph-pins:v1", "image", JSON.stringify(["newer"]))

  expect(await GraphPinsService.read()).toEqual({ video: ["seedance-2-5"], image: ["newer"] })
  await db.delete(graphPins)
  expect(await GraphPinsService.read()).toEqual({ video: ["seedance-2-5"], image: ["newer"] })
})
