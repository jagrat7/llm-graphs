import { afterEach, expect, it, vi } from "vitest"

import {
  BENCHMARK_OVERDUE_WINDOWS,
  BENCHMARK_REVIEW_MS,
  BENCHMARK_REMOVAL_MS,
  CHECKED_SUFFIX,
  DAY_MS,
  SOURCE_STAMPS_KEY,
} from "#/packages/contracts"

import { SourceCache } from "../cache/cache"
import { ProvidersService } from "../providers"
import { seededStore, service, sources } from "./fixture-service"

afterEach(() => {
  vi.unstubAllGlobals()
})

const frontier = ProvidersService.metricSources.frontierCode

function feed(models: Array<string>, score: number, cost = 1) {
  const byModel = (value: unknown) => Object.fromEntries(models.map((name) => [name, value]))
  return {
    models,
    harness: byModel("devin"),
    efforts: byModel(["medium"]),
    subsets: { main: 100 },
    data: byModel({
      medium: { main: { new_score: score, correct: score, cost, tokens: 1, flagged_rate: 0 } },
    }),
  }
}

it("keeps the baseline and model additions across instances, unchanged checks, score revisions and outages", async () => {
  const clock = { now: Date.parse("2027-01-01T00:00:00Z") }
  const store = await seededStore(clock)
  const cache = new SourceCache(store, () => clock.now)
  const stamp = () => new Date(clock.now).toISOString()
  const fetch = vi.fn<() => Promise<Response>>()
  vi.stubGlobal("fetch", fetch)
  const check = async () => {
    // The other feeds are current throughout this exercise.
    for (const source of sources) {
      if (source !== frontier)
        await store.setHashField(SOURCE_STAMPS_KEY, source.cacheKey + CHECKED_SUFFIX, stamp())
    }
    const report = await service(store, clock).getBenchmarkActivity()
    return report.benchmarks.find(({ source }) => source === frontier.name)!
  }
  const refresh = async (payload: ReturnType<typeof feed>) => {
    fetch.mockResolvedValueOnce(Response.json(payload))
    await cache.refreshNow(frontier)
    return check()
  }

  const initial = ["Model X", "Model Y"]
  const first = await refresh(feed(initial, 0.25))
  expect(first.status).toBe("active")
  const added = stamp()
  clock.now += DAY_MS
  const reordered = await refresh(feed(initial.toReversed(), 0.25, 2))
  expect(reordered.activity).toEqual(first.activity)
  expect(reordered.checkedAt).toBe(stamp())

  clock.now += BENCHMARK_REVIEW_MS - DAY_MS
  const inactive = await refresh(feed(initial.toReversed(), 0.25, 2))
  expect(inactive).toMatchObject({
    status: "inactive",
    action: "investigate",
    checkedAt: stamp(),
    activity: first.activity,
  })

  clock.now += DAY_MS
  const revised = await refresh(feed(initial, 0.5))
  expect(revised).toMatchObject({
    status: "no-new-models",
    activity: { modelsAddedAt: added, resultsChangedAt: stamp() },
  })

  clock.now += BENCHMARK_REMOVAL_MS - BENCHMARK_REVIEW_MS - DAY_MS
  const stale = await refresh(feed(initial, 0.5))
  expect(stale.action).toBe("removal-review")
  const archive = await service(store, clock).getBenchmarkArchive(frontier.name)
  expect(archive?.rows.map((row) => row.sourceModelId)).toEqual(["model-x", "model-y"])
  expect(await service(store, clock).getBenchmarkArchive("modelsDevListing")).toBeNull()
  clock.now += frontier.refreshWindowMs * BENCHMARK_OVERDUE_WINDOWS + 1
  fetch.mockImplementation(async () => new Response(null, { status: 503 }))
  expect(await check()).toMatchObject({
    status: "overdue",
    action: "repair",
    activity: revised.activity,
    checkedAt: stale.checkedAt,
  })

  clock.now += DAY_MS
  const resumed = await refresh(feed(["Model Y", "Model Z"], 0.5))
  expect(resumed).toMatchObject({
    status: "active",
    action: null,
    activity: { modelsAddedAt: stamp(), resultsChangedAt: stamp(), addedModels: ["model-z"] },
  })
})

it("treats a first fetch as a baseline, and an old release as coverage evidence only", async () => {
  const clock = { now: Date.parse("2027-01-01T00:00:00Z") }
  const store = await seededStore(clock)
  const at = new Date(clock.now).toISOString()
  for (const source of sources) {
    await store.setHashField(SOURCE_STAMPS_KEY, source.cacheKey + CHECKED_SUFFIX, at)
  }
  await store.set(frontier.cacheKey, null)
  vi.stubGlobal("fetch", async () => Response.json(feed(["GPT-4"], 0)))
  const report = await service(store, clock).getBenchmarkActivity()
  const board = report.benchmarks.find(({ source }) => source === frontier.name)
  expect(board).toMatchObject({
    status: "old-coverage",
    models: 1,
    activity: { trackingSince: at, resultsChangedAt: null, modelsAddedAt: null, addedModels: [] },
  })
})
