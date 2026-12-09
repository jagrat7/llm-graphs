import { useMemo, useState } from "react"

import type { Metric } from "#/ui/lib/metrics"
import type { ProviderName } from "#/server/api"
import type { Model } from "#/ui/lib/model-view"
import type { ChartExamples } from "#/ui/lib/examples"
import type { ChartView } from "#/ui/lib/chart-views"

import { BarChart } from "#/ui/components/bar-chart"
import { ChartViewSwitch } from "#/ui/components/chart-view-switch"
import { DataState } from "#/ui/components/data-state"
import { QuadrantChart } from "#/ui/components/quadrant-chart"
import { ScatterChart } from "#/ui/components/scatter-chart"
import { isRatioMetric } from "#/ui/lib/metrics"
import { buildPlotData, type AxisScale } from "#/ui/lib/comparison-plot-data"
import { CHART_FRAME_CLASS } from "#/ui/lib/layout-styles"
import { stackedAxis } from "#/ui/lib/stacking"
import { useProvidersInfo } from "#/ui/lib/use-providers-info"

/**
 * The 2D comparison: plots the models on two metrics and draws them as a scatter, bars or
 * quadrants.
 * It opens on bars where every effort of a model shares one metric, on quadrants or bars at
 * random where no model has more than one effort, otherwise the scatter.
 */
export function ComparisonChart({
  models,
  sources,
  xMetric,
  yMetric,
  highlight = null,
  getShareLink,
  logMetrics,
  onLogMetricChange,
  view: chosenView,
  onViewChange,
  frontier,
  onFrontierChange,
  examples,
}: {
  models: Array<Model>
  sources: Record<"x" | "y", ProviderName | null>
  xMetric: Metric
  yMetric: Metric
  /** Model id to emphasise, e.g. while its picker pill is hovered. */
  highlight?: string | null
  /** The page's link to this exact comparison, for the share menu. */
  getShareLink?: () => string
  /** Metrics the reader put on a log scale; every other axis is linear. */
  logMetrics: ReadonlyArray<Metric>
  onLogMetricChange: (metric: Metric, log: boolean) => void
  /** The reader's pick of graph, which the page keeps in the link; unset, the data decides. */
  view?: ChartView
  onViewChange: (view: ChartView) => void
  /** Whether the scatter draws its Pareto frontier. */
  frontier: boolean
  onFrontierChange: (on: boolean) => void
  examples?: ChartExamples
}) {
  const info = useProvidersInfo()
  // Rolled once when the chart mounts, so redraws and tab switches keep it. Charts with no
  // reasoning levels open on it, so readers meet the views besides the scatter.
  const [singleLevelView] = useState<ChartView>(() => (Math.random() < 0.5 ? "quadrant" : "bars"))
  const { x: xSource, y: ySource } = sources
  // The page builds its sources afresh each render; the views memoise on this one.
  const plotSources = useMemo(() => ({ x: xSource, y: ySource }), [xSource, ySource])
  // A log choice follows the metric, whichever axis it moves to.
  const scaleOf = (metric: Metric): AxisScale => (logMetrics.includes(metric) ? "log" : "linear")
  const xScale = scaleOf(xMetric)
  const yScale = scaleOf(yMetric)
  const data = useMemo(
    () =>
      buildPlotData(
        models,
        { x: xMetric, y: yMetric },
        {
          x: isRatioMetric(xMetric, xSource, info),
          y: isRatioMetric(yMetric, ySource, info),
        },
        { x: xScale, y: yScale },
      ),
    [models, xMetric, yMetric, xSource, ySource, info, xScale, yScale],
  )
  const flat = useMemo(() => stackedAxis(data), [data])

  if (data.points.length === 0) {
    return <DataState className={CHART_FRAME_CLASS} title="No models have both selected metrics" />
  }

  // A selected model can still be off the chart for lack of a metric; emphasising it
  // would only dim everything that is plotted.
  const lit = data.series.some((series) => series.points[0]?.model.model === highlight)
    ? highlight
    : null
  const singleLevel = data.series.every((series) => series.points.length === 1)
  const view: ChartView =
    chosenView ?? (flat != null ? "bars" : singleLevel ? singleLevelView : "scatter")
  const frame = {
    data,
    sources: plotSources,
    highlight: lit,
    getShareLink,
    examples,
    viewSwitch: <ChartViewSwitch view={view} onChange={onViewChange} />,
  }

  // Groups line up along the shared metric where there is one, otherwise along the x axis,
  // so the bars measure the y metric as the scatter's heights do.
  if (view === "bars") return <BarChart {...frame} flat={flat ?? "x"} />
  if (view === "quadrant") return <QuadrantChart {...frame} onLogMetricChange={onLogMetricChange} />

  return (
    <ScatterChart
      {...frame}
      onLogMetricChange={onLogMetricChange}
      frontier={frontier}
      onFrontierChange={onFrontierChange}
    />
  )
}
