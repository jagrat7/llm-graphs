import { fc, it } from "@fast-check/vitest"
import { beforeEach, expect, vi } from "vitest"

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

const changes = fc.array(
  fc.record({
    tab: fc.constantFrom("video", "image", "coding"),
    models: fc.option(
      fc.array(fc.constantFrom("seedance-2-5", "veo-3-1", "seedream-5-0", "9", 'say "hi"'), {
        maxLength: 4,
      }),
      { nil: null },
    ),
  }),
  { minLength: 1, maxLength: 8 },
)

it.prop([changes], { numRuns: 25 })(
  "keeps each tab's latest pins in Redis and Neon, null handing a tab back to the code, and puts them back once Redis loses them",
  async (sets) => {
    const { db } = await useTestDatabase()
    cache = new SourceCache(new MemoryStore())
    const expected: Record<string, ReadonlyArray<string>> = {}

    for (const { tab, models } of sets) {
      if (models == null) delete expected[tab]
      else expected[tab] = models
      expect(await GraphPinsService.set(tab, models)).toEqual(expected)
    }
    expect(await GraphPinsService.read()).toEqual(expected)
    const rows = await db.select().from(graphPins)
    expect(Object.fromEntries(rows.map((row) => [row.tab, row.models]))).toEqual(expected)

    cache = new SourceCache(new MemoryStore())
    expect(await GraphPinsService.read()).toEqual(expected)
  },
  30_000,
)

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

it("leaves a tab whose pins it can't read to the code, and reads the rest", async () => {
  await GraphPinsService.set("image", ["seedream-5-0"])
  await cache.writeSharedHashField("llm-scores:graph-pins:v1", "video", "seedance")

  expect(await GraphPinsService.read()).toEqual({ image: ["seedream-5-0"] })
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
