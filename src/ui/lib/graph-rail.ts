import type { ModelSnapshot, ProviderName, ProvidersInfo } from "#/server/api"
import type { PlotData } from "./comparison-plot-data"
import type { ComparisonSettings } from "./comparison-view"
import type { GraphSearch } from "./graph-state"
import type { Metric } from "./metrics"

import { activeCategoryGraph, CATEGORY_GRAPHS } from "./category-graphs"
import { buildPlotData } from "./comparison-plot-data"
import { comparisonModels } from "./comparison-view"
import { axisSettings, hasMeaningfulComparison } from "./graph-state"
import { isRatioMetric } from "./metrics"

/** The X axes a category's score is also plotted against, after its own. */
const RAIL_X: ReadonlyArray<Metric> = ["cost", "speed", "price"]

function axisScale(metric: Metric, logMetrics: ReadonlyArray<Metric>) {
  return logMetrics.includes(metric) ? "log" : "linear"
}

export type RailGraph = { x: Metric; xSource: ProviderName | null; plot: PlotData }

/**
 * The graphs a category offers beside the one on screen: its Y against each X it can draw, with
 * the picked models plotted on each. Empty for a 3D chart, a chart no category describes, or a
 * category with only one graph.
 */
export function graphRail(
  search: GraphSearch,
  info: ProvidersInfo,
  snapshot: ModelSnapshot,
  settings: ComparisonSettings,
  picked: ReadonlyArray<string>,
  logMetrics: ReadonlyArray<Metric>,
): Array<RailGraph> {
  if (search.z != null) return []
  const category = activeCategoryGraph(axisSettings(search, info), info)
  const graph = CATEGORY_GRAPHS.find((candidate) => candidate.key === category)
  if (graph == null) return []

  const shown = new Set(picked)
  const xs = [...new Set([graph.x, ...RAIL_X, search.x])].filter((x) => x !== search.y)
  const rail = xs.flatMap((x) => {
    const onScreen = x === search.x
    const candidate: GraphSearch = {
      x,
      y: search.y,
      xSource: onScreen ? search.xSource : undefined,
      ySource: search.ySource,
    }
    if (!onScreen && !hasMeaningfulComparison(candidate, info, snapshot)) return []

    const axes = axisSettings(candidate, info)
    const models = comparisonModels(snapshot, info, candidate, settings).models.filter((model) =>
      shown.has(model.model),
    )
    const plot = buildPlotData(
      models,
      { x, y: search.y },
      {
        x: isRatioMetric(x, axes.x.source, info),
        y: isRatioMetric(search.y, axes.y.source, info),
      },
      { x: axisScale(x, logMetrics), y: axisScale(search.y, logMetrics) },
    )

    return [{ x, xSource: axes.x.source, plot }]
  })

  return rail.length > 1 ? rail : []
}
