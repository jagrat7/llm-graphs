import type { AxisState } from "#/ui/components/axis-controls"
import type { GraphPins, ProvidersInfo, ProviderName, ModelSnapshot } from "#/server/api"
import type { MetricBinding } from "./model-view"

import { DEFAULT_PICK_LIMITS } from "#/packages/contracts"

import {
  activeCategoryGraph,
  categoryGraphSearch,
  pinnedModels,
  type CategoryGraph,
  type CategoryKey,
} from "./category-graphs"
import { defaultPicks, offeredVariants } from "./model-view"
import { buildPlotData, plotQuality } from "./comparison-plot-data"
import {
  isTaskMetric,
  METRICS,
  METRIC_CONFIG,
  resolveSource,
  metricProviders,
  type Metric,
} from "./metrics"

export type GraphSearch = {
  x: Metric
  y: Metric
  z?: Metric
  xSource?: string
  ySource?: string
  zSource?: string
}
export const AXIS_SOURCE_KEY = { x: "xSource", y: "ySource", z: "zSource" } as const

/**
 * The one benchmark the task metrics on a chart are read from when no score names it: the linked
 * one if it publishes them all, else, for output tokens, the first that does. Tokens no benchmark
 * publishes beside the rest keep their own source, so the chart says what is missing rather than
 * joining two benchmarks' runs. Null leaves cost and duration to `resolveSource`.
 */
function sharedTaskSource(
  taskMetrics: ReadonlyArray<Metric>,
  linked: string | undefined,
  info: ProvidersInfo,
): ProviderName | null {
  const hasTokens = taskMetrics.includes("tokens")
  const needed: ReadonlyArray<Metric> = hasTokens ? taskMetrics : ["cost", "duration"]
  const publishesAll = (id: ProviderName) =>
    needed.every((metric) => info.metricProviders[METRIC_CONFIG[metric].dataKey].includes(id))
  const linkedSource = info.metricProviders[METRIC_CONFIG[needed[0]].dataKey].find(
    (id) => id === linked && publishesAll(id),
  )
  if (linkedSource != null || !hasTokens) return linkedSource ?? null
  const offered = metricProviders("tokens", info)

  return offered.find(publishesAll) ?? offered[0]
}

export function axisSettings(search: GraphSearch, info: ProvidersInfo): AxisState {
  const scoreAxis = (["x", "y", "z"] as const).find((axis) => search[axis] === "score")
  const taskAxes = (["x", "y", "z"] as const).flatMap((axis) => {
    const metric = search[axis]
    return metric != null && isTaskMetric(metric)
      ? [{ metric, source: search[AXIS_SOURCE_KEY[axis]] }]
      : []
  })
  const taskMetrics = taskAxes.map(({ metric }) => metric)
  const linkedTaskSource = taskAxes.find(({ source }) => source != null)?.source
  const scoreSource =
    scoreAxis == null
      ? sharedTaskSource(taskMetrics, linkedTaskSource, info)
      : resolveSource(
          "score",
          search[AXIS_SOURCE_KEY[scoreAxis]],
          info,
          // A link with a retired benchmark still needs a score source that can supply these.
          taskMetrics.includes("tokens")
            ? sharedTaskSource(taskMetrics, undefined, info)
            : taskMetrics.includes("duration")
              ? resolveSource("duration", undefined, info)
              : null,
        )
  const setting = (metric: Metric | null, source?: string) => ({
    metric,
    source: metric == null ? null : resolveSource(metric, source, info, scoreSource),
  })
  return {
    x: setting(search.x, search.xSource),
    y: setting(search.y, search.ySource),
    z: setting(search.z ?? null, search.zSource),
  }
}

/** Removed boards whose old links open on the board that measures the same thing. */
const SUCCESSORS = new Map<string, ProviderName>([["higgsfieldArenaText", "arena"]])

/** Old links that explicitly picked AA's former Cost meant token pricing. */
export function upgradeLegacySearch<T extends GraphSearch>(search: T): T {
  for (const axis of ["x", "y", "z"] as const) {
    const key = AXIS_SOURCE_KEY[axis]
    const successor = SUCCESSORS.get(search[key] ?? "")
    if (successor) search[key] = successor
    if (search[axis] === "cost" && search[key] === "artificialAnalysis") {
      search[axis] = "price"
    }
  }

  return search
}

/**
 * Each axis's resolved source, for a link that should keep its benchmarks when the
 * defaults change. Task metrics follow a pinned score. Without a score axis
 * pin their shared benchmark directly.
 */
export function shareSources(search: GraphSearch, info: ProvidersInfo) {
  const axes = axisSettings(search, info)
  const pinned = (axis: "x" | "y" | "z") => {
    const metric = axes[axis].metric

    return metric == null || (scoreSourceOf(axes) != null && isTaskMetric(metric))
      ? undefined
      : (axes[axis].source ?? undefined)
  }

  return { xSource: pinned("x"), ySource: pinned("y"), zSource: pinned("z") }
}

export function axisBindings(axes: AxisState, info: ProvidersInfo): Array<MetricBinding> {
  return Object.values(axes).flatMap(({ metric, source }) =>
    metric == null || source == null
      ? []
      : [
          {
            metric: METRIC_CONFIG[metric].dataKey,
            source,
            scope: info.scopes[source][METRIC_CONFIG[metric].dataKey],
          },
        ],
  )
}

export function unavailableMetrics(axes: AxisState, info: ProvidersInfo) {
  return Object.values(axes).filter(
    ({ metric, source }) =>
      metric != null &&
      source != null &&
      !info.metricProviders[METRIC_CONFIG[metric].dataKey].includes(source),
  )
}

export function scoreSourceOf(axes: AxisState): ProviderName | null {
  return Object.values(axes).find((axis) => axis.metric === "score")?.source ?? null
}

/** Use the same measured configurations and variation checks as the rendered chart. */
export function hasMeaningfulComparison(
  search: GraphSearch,
  info: ProvidersInfo,
  snapshot: ModelSnapshot,
  pins: GraphPins = {},
) {
  const axes = axisSettings(search, info)
  if (unavailableMetrics(axes, info).length) return false
  const bindings = axisBindings(axes, info)
  const offered = offeredVariants(snapshot, bindings)
  const picks = new Set(
    defaultPicks(
      snapshot,
      offered,
      scoreSourceOf(axes),
      info,
      bindings.map((b) => b.metric),
      DEFAULT_PICK_LIMITS,
      pinnedModels(axes, info, pins),
    ),
  )
  return plotQuality(
    buildPlotData(
      offered.filter((model) => picks.has(model.model)),
      search,
    ),
  ).meaningful
}

/** The models a graph tab's chart can draw, so a pin is only ever a model the tab can open on. */
export function categoryGraphModels(
  graph: CategoryGraph,
  info: ProvidersInfo,
  snapshot: ModelSnapshot,
): Set<string> {
  const search = categoryGraphSearch(graph, info)
  if (search == null) return new Set()
  const bindings = axisBindings(axisSettings(search, info), info)

  return new Set(offeredVariants(snapshot, bindings).map((model) => model.model))
}

/** Switching benchmarks keeps the closest usable graph, rather than leaving incompatible axes. */
export function compatibleComparison(
  search: GraphSearch,
  info: ProvidersInfo,
  snapshot: ModelSnapshot,
  pins: GraphPins = {},
): GraphSearch {
  if (hasMeaningfulComparison(search, info, snapshot, pins)) return search
  const source = scoreSourceOf(axisSettings(search, info))
  if (source == null) return search
  const distance = (candidate: GraphSearch) =>
    (["x", "y", "z"] as const).reduce(
      (total, axis) =>
        total + (candidate[axis] === search[axis] ? 0 : search[axis] === "score" ? 4 : 1),
      0,
    )
  return (
    graphCases(info)
      .filter((item) => item.source === source && (search.z != null || item.search.z == null))
      .map((item) => item.search)
      .toSorted((a, b) => distance(a) - distance(b))
      .find((candidate) => hasMeaningfulComparison(candidate, info, snapshot, pins)) ?? search
  )
}

/** Linear in provider count: all axis orders, with each selectable score benchmark. */
export function graphCases(info: ProvidersInfo, { allOrders = true, allSources = false } = {}) {
  const metrics = METRICS
  return metrics.flatMap((x) =>
    metrics
      .filter((y) => y !== x && (allOrders || metrics.indexOf(y) > metrics.indexOf(x)))
      .flatMap((y) =>
        [
          undefined,
          ...metrics.filter(
            (z) => z !== x && z !== y && (allOrders || metrics.indexOf(z) > metrics.indexOf(y)),
          ),
        ].flatMap((z) => {
          const scoreAxis = x === "score" ? "x" : y === "score" ? "y" : z === "score" ? "z" : null
          return (scoreAxis == null ? [null] : info.metricProviders.score).flatMap((source) => {
            const search: GraphSearch = {
              x,
              y,
              ...(z ? { z } : {}),
              ...(scoreAxis && source ? { [AXIS_SOURCE_KEY[scoreAxis]]: source } : {}),
            }
            let searches = [search]
            if (allSources)
              for (const axis of ["x", "y", "z"] as const) {
                const metric = search[axis]
                if (metric == null || metric === "score" || isTaskMetric(metric)) continue
                const sources = metricProviders(metric, info)
                if (sources.length > 1)
                  searches = searches.flatMap((item) =>
                    sources.map((choice) => ({ ...item, [AXIS_SOURCE_KEY[axis]]: choice })),
                  )
              }
            return searches.map((item) => ({
              key: `${x}/${y}/${z ?? "2d"}/${source ?? "default"}${allSources ? `/${item.xSource ?? ""}/${item.ySource ?? ""}/${item.zSource ?? ""}` : ""}`,
              search: item,
              source,
            }))
          })
        }),
      ),
  )
}

/**
 * A Y benchmark from another open chip moves the chart to that chip, so it opens the way a click
 * on the chip would: on the reader's own picks and the chip's saved view and log axes, rather
 * than the last chip's models.
 */
export function switchedGraph<
  Search extends GraphSearch & {
    models?: unknown
    view?: unknown
    log?: unknown
    linear?: unknown
  },
>(next: Search, from: CategoryKey | null, info: ProvidersInfo): { search: Search; moved: boolean } {
  const to = activeCategoryGraph(axisSettings(next, info), info)
  if (from == null || to == null || to === from) return { search: next, moved: false }

  return {
    search: { ...next, models: undefined, view: undefined, log: undefined, linear: undefined },
    moved: true,
  }
}
