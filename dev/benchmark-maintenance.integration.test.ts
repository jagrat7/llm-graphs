import { afterEach, expect, it, vi } from "vitest"
import { BENCHMARK_REMOVAL_MS, CHECKED_SUFFIX, SOURCE_STAMPS_KEY } from "#/packages/contracts"
import {
  seededStore,
  service,
  sources,
} from "../src/server/services/model-aggregator/fixture-service"
import { ProvidersService } from "../src/server/services/providers"
import { maintenancePlan, retirement, revival } from "./benchmark-maintenance"

afterEach(() => vi.unstubAllGlobals())

it("guards a removal against intervening additions and probes the frozen results for genuinely new models", async () => {
  const clock = { now: Date.parse("2027-01-01") + BENCHMARK_REMOVAL_MS }
  const store = await seededStore(clock)
  for (const source of sources)
    await store.setHashField(
      SOURCE_STAMPS_KEY,
      source.cacheKey + CHECKED_SUFFIX,
      new Date(clock.now).toISOString(),
    )
  const app = service(store, clock)
  const cursor = ProvidersService.metricSources.cursorBench
  const plan = maintenancePlan(await app.getBenchmarkActivity())
  const board = plan.find((item) => item.source === cursor.name)!
  const archive = await app.getBenchmarkArchive(cursor.name)
  if (!archive) throw new Error("No archive")
  const frozen = retirement(board, archive)
  expect(() => retirement({ ...board, action: "repair" }, archive)).toThrow()
  expect(() =>
    retirement(board, {
      ...archive,
      activity: { ...archive.activity!, modelsAddedAt: new Date(clock.now).toISOString() },
    }),
  ).toThrow()
  const known = frozen.rows[0].rawId
  const http = vi.fn<() => Promise<Response>>()
  vi.stubGlobal("fetch", http)
  for (const names of [[known], [known, "GPT-Next High"]]) {
    const rows = names.map(
      (name) => `<tr><td>1</td><td>${name}</td><td>44%</td><td>$1</td><td>100</td><td>10</td></tr>`,
    )
    const header = ["", "Model", "Score", "Cost / task", "Tokens / task", "Steps / task"].map(
      (cell) => `<th>${cell}</th>`,
    )
    http.mockResolvedValueOnce(
      new Response(
        `<h1>CursorBench 4.1</h1><table><thead>${header.join("")}</thead><tbody>${rows.join("")}</tbody></table>`,
      ),
    )
    expect(await revival(frozen)).toEqual(names.length === 1 ? [] : ["gpt-next"])
  }
})
