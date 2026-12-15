import { expect, it } from "vitest"
import { BENCHMARK_REMOVAL_MS, CHECKED_SUFFIX, SOURCE_STAMPS_KEY } from "#/packages/contracts"
import {
  seededStore,
  service,
  sources,
} from "../src/server/services/model-aggregator/fixture-service"
import { ProvidersService } from "../src/server/services/providers"
import { maintenancePlan, removalBlockers } from "./benchmark-maintenance"

async function planAfterQuietPeriod() {
  const clock = { now: Date.parse("2027-01-01") + BENCHMARK_REMOVAL_MS }
  const store = await seededStore(clock)
  for (const source of sources)
    await store.setHashField(
      SOURCE_STAMPS_KEY,
      source.cacheKey + CHECKED_SUFFIX,
      new Date(clock.now).toISOString(),
    )
  return maintenancePlan(await service(store, clock).getBenchmarkActivity())
}

it("clears a due removal only when nothing else still reads the board", async () => {
  const plan = await planAfterQuietPeriod()
  const info = ProvidersService.info()
  const cursor = plan.find((item) => item.source === "cursorBench")!
  expect(cursor.branch).toBe("maintenance/benchmark-cursorBench")
  expect(removalBlockers({ ...cursor, action: "removal-review" }, info)).toEqual([])
  expect(removalBlockers({ ...cursor, action: "investigate" }, info)).toEqual([
    "No removal review due",
  ])
  expect(
    removalBlockers({ ...cursor, action: "investigate" }, info, "https://example.com/notice"),
  ).toEqual([])

  // DesignArena supplies another board's task costs, so removing it would break that chart.
  const borrowed = ProvidersService.names.flatMap((id) => ProvidersService.taskCostsFrom(id) ?? [])
  for (const source of new Set(borrowed)) {
    const board = plan.find((item) => item.source === source)!
    expect(removalBlockers({ ...board, action: "removal-review" }, info).join()).toContain(
      "Migrate dependent cost and duration sources first",
    )
  }

  // METR is the only source of the task horizon, so its removal must take the metric with it.
  const metr = plan.find((item) => item.source === "metr")!
  expect(removalBlockers({ ...metr, action: "removal-review" }, info).join()).toContain(
    "Remove metrics left without a source: horizon80",
  )
})
