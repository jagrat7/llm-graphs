import { fc, it } from "@fast-check/vitest"
import { afterEach, beforeEach, expect, vi } from "vitest"

import { MemoryStore, SourceCache } from "#/server/services/cache/cache"
import { ModelAggregatorService } from "#/server/services/model-aggregator"
import { fixtures } from "#/server/services/model-aggregator/fixture-inputs"
import { ProvidersService } from "#/server/services/providers"
import { SOURCE_STAMPS_KEY } from "#/packages/contracts"
import { buildPlotData, plotQuality } from "./comparison-plot-data"
import {
  graphCases,
  axisSettings,
  axisBindings,
  unavailableMetrics,
  scoreSourceOf,
  compatibleComparison,
  hasMeaningfulComparison,
  AXIS_SOURCE_KEY,
  type GraphSearch,
} from "./graph-state"
import { defaultPicks, offeredVariants } from "./model-view"
import { METRICS, METRIC_CONFIG } from "./metrics"
import { Route } from "#/ui/routes/index"

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the route's own search parser
const parseSearch = Route.options.validateSearch as (search: Record<string, unknown>) => GraphSearch

/** Every source's committed payload, as the refresh job leaves it in the store. */
const payloads = [
  ...Object.values(ProvidersService.metricSources).map((source) => ({
    key: source.cacheKey,
    value: fixtures[source.name],
  })),
  { key: ProvidersService.catalog.cacheKey, value: fixtures.modelsDev },
]
/** The earliest fixture's fetch time, so no payload is stale and nothing reaches the network. */
const now = () => Math.min(...payloads.map(({ value }) => Date.parse(value.fetchedAt)))

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new Error("the sweep reads the store, never the network"))),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

async function aggregator() {
  const store = new MemoryStore(now)

  for (const { key, value } of payloads)
    await store.setWithHashField(key, value, SOURCE_STAMPS_KEY, key, value.fetchedAt)

  return new ModelAggregatorService(new SourceCache(store, now), "build-1", now, false, (task) => {
    void task
  })
}

it("draws every registered benchmark and metric set from the snapshot the service builds", async () => {
  const info = ProvidersService.info()
  const service = await aggregator()
  const snapshot = await service.getSnapshot()
  const measuredByEntry = ProvidersService.record((source) => {
    const rows = new Map<string, (typeof snapshot.variants)[typeof source]>()
    for (const row of snapshot.variants[source]) {
      const group = rows.get(row.entryId) ?? []
      group.push(row)
      rows.set(row.entryId, group)
    }
    return rows
  })
  // Axis permutations share the same joins/domains: cover each metric set and every source.
  const cases = graphCases(info, { allOrders: false, allSources: true })
  expect(new Set(cases.map((item) => item.key)).size).toBe(cases.length)
  expect(new Set(METRICS.map((metric) => METRIC_CONFIG[metric].dataKey))).toEqual(
    new Set(Object.keys(info.metricProviders)),
  )
  expect((await service.getDiagnostics()).counts.failures).toBe(0)
  expect(fetch).not.toHaveBeenCalled()
  for (const source of ProvidersService.names)
    expect(snapshot.variants[source].length, source).toBeGreaterThan(0)

  for (const { key, search } of cases) {
    const axes = axisSettings(search, info)
    const bindings = axisBindings(axes, info)
    const offered = offeredVariants(snapshot, bindings)
    if (unavailableMetrics(axes, info).length > 0) {
      expect(offered, key).toHaveLength(0)
      continue
    }
    if (offered.length === 0) continue // Safe refusal when configurations cannot match.
    const comparable =
      new Set(offered.map((row) => row.model)).size >= 2 &&
      bindings.every((binding) => new Set(offered.map((row) => row[binding.metric])).size >= 2)
    const picks = defaultPicks(
      snapshot,
      offered,
      scoreSourceOf(axes),
      info,
      bindings.map((b) => b.metric),
    )
    const plot = buildPlotData(
      offered.filter((row) => picks.includes(row.model)),
      search,
    )
    const validCoordinates = plot.points.every((point) =>
      plot.axes.every(
        (axis) =>
          Number.isFinite(point.values[axis]) && point.unit[axis] >= 0 && point.unit[axis] <= 1,
      ),
    )
    const validProvenance = plot.points.every((point) =>
      bindings.every((binding) => {
        const measured = measuredByEntry[binding.source].get(point.model.model) ?? []
        const exact = measured.find(
          (row) =>
            row.mode === point.model.mode &&
            row.level === point.model.level &&
            row.configuration === point.model.configuration,
        )
        const valueMatches =
          binding.scope === "model"
            ? measured.some((row) => row.metrics[binding.metric] === point.model[binding.metric])
            : point.model[binding.metric] === exact?.metrics[binding.metric]
        return valueMatches && point.model.sources[binding.metric] === binding.source
      }),
    )
    expect(
      {
        drawn: plot.points.length > 0,
        meaningful: plotQuality(plot).meaningful,
        excluded: plot.excludedCount,
        validCoordinates,
        validProvenance,
      },
      key,
    ).toEqual({
      drawn: true,
      meaningful: comparable,
      excluded: 0,
      validCoordinates: true,
      validProvenance: true,
    })
  }
  for (const source of info.metricProviders.score) {
    const compatible = compatibleComparison(
      { x: "cost", y: "score", z: "speed", ySource: source },
      info,
      snapshot,
    )
    expect(hasMeaningfulComparison(compatible, info, snapshot), source).toBe(true)
    expect(scoreSourceOf(axisSettings(compatible, info))).toBe(source)
  }
  expect(
    compatibleComparison({ x: "cost", y: "score", z: "speed", ySource: "arena" }, info, snapshot),
  ).toEqual({ x: "price", y: "score", z: "speed", ySource: "arena" })
  expect(
    compatibleComparison({ x: "cost", y: "score", ySource: "bigBenchAudio" }, info, snapshot),
  ).toEqual({ x: "dynamics", y: "score", ySource: "bigBenchAudio" })
})

// Regression: #224, an old Higgsfield Arena Text link opened score against votes with no models.
// A shared link always pins its score axis, and pins votes too when it's on another axis.
it.prop([fc.constantFrom<ReadonlyArray<"x" | "y">>(["y"], ["x", "y"])], { numRuns: 2 })(
  "opens an old Higgsfield Arena Text link on Arena, which draws its score against votes",
  async (pinned) => {
    const info = ProvidersService.info()
    const snapshot = await (await aggregator()).getSnapshot()
    const link = Object.fromEntries([
      ["x", "votes"],
      ["y", "score"],
      ...pinned.map((axis) => [AXIS_SOURCE_KEY[axis], "higgsfieldArenaText"]),
    ])
    const search = parseSearch(link)

    expect(scoreSourceOf(axisSettings(search, info))).toBe("arena")
    expect(hasMeaningfulComparison(search, info, snapshot)).toBe(true)
  },
)
