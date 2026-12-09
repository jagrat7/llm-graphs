import { fc, it } from "@fast-check/vitest"
import { beforeEach, expect } from "vitest"

import { GRAPH_PINS_KEY } from "#/packages/contracts"

import { MemoryStore, SourceCache, useSourceCache } from "../cache/cache"
import { useDatabase } from "../db/client"
import { graphPins } from "../db/schema"
import { useTestDatabase } from "../db/test-database"

import { GraphPinsService } from "./index"

let cache = new SourceCache(new MemoryStore())

/** A new, empty Redis in memory, as the pins see it. */
function freshRedis() {
  cache = new SourceCache(new MemoryStore())
  useSourceCache(cache)
}

beforeEach(() => {
  freshRedis()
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
    freshRedis()
    const expected: Record<string, ReadonlyArray<string>> = {}

    for (const { tab, models } of sets) {
      if (models == null) delete expected[tab]
      else expected[tab] = models
      expect(await GraphPinsService.set(tab, models)).toEqual(expected)
    }
    expect(await GraphPinsService.read()).toEqual(expected)
    const rows = await db.select().from(graphPins)
    expect(Object.fromEntries(rows.map((row) => [row.tab, row.models]))).toEqual(expected)

    freshRedis()
    expect(await GraphPinsService.read()).toEqual(expected)
  },
)

// Regression: 31fef70, two tabs pinned at once overwrote each other in one shared value.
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
  await cache.writeSharedHashField(GRAPH_PINS_KEY, "video", "seedance")

  expect(await GraphPinsService.read()).toEqual({ image: ["seedream-5-0"] })
})

// Regression: 74eb7a6, pins Redis lost stayed lost though Neon kept them.
it("puts the pins back from Neon once, when Redis lost them", async () => {
  const { db } = await useTestDatabase()
  await db.insert(graphPins).values([
    { tab: "video", models: ["seedance-2-5"] },
    { tab: "image", models: ["seedream-5-0"] },
  ])
  await cache.writeSharedHashField(GRAPH_PINS_KEY, "image", JSON.stringify(["newer"]))

  expect(await GraphPinsService.read()).toEqual({ video: ["seedance-2-5"], image: ["newer"] })
  await db.delete(graphPins)
  expect(await GraphPinsService.read()).toEqual({ video: ["seedance-2-5"], image: ["newer"] })
})
