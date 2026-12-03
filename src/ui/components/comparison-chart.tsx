import { useMemo, useState } from "react"

import type { Metric } from "#/ui/lib/metrics"
import type { ProviderName } from "#/server/api"
import type { Model } from "#/ui/lib/model-view"
import type { ChartExamples } from "#/ui/lib/examples"

import { BarChart } from "#/ui/components/bar-chart"
import { DataState } from "#/ui/components/data-state"
import { ScatterChart } from "#/ui/components/scatter-chart"
import { ToggleGroup, ToggleGroupItem } from "#/ui/components/ui/toggle-group"
import { isRatioMetric } from "#/ui/lib/metrics"
import { buildPlotData, type AxisScale } from "#/ui/lib/comparison-plot-data"
import { CHART_FRAME_CLASS } from "#/ui/lib/layout-styles"
import { stackedAxis } from "#/ui/lib/stacking"
import { useProvidersInfo } from "#/ui/lib/use-providers-info"

type ChartView = "bars" | "scatter"

/**
 * Picks bars or the scatter for any pair of metrics. The bar view's axis title already
 * says how groups are sorted, so the switch stays bare.
 */
function ViewSwitch({ view, onChange }: { view: ChartView; onChange: (view: ChartView) => void }) {
  return (
    <ToggleGroup
      aria-label="Chart view"
      size="sm"
      variant="outline"
      spacing={0}
      value={[view]}
      onValueChange={(values) => {
        const next = values[0]

        if (next === "bars" || next === "scatter") onChange(next)
      }}
    >
      <ToggleGroupItem value="bars">Bars</ToggleGroupItem>
      <ToggleGroupItem value="scatter">Scatter</ToggleGroupItem>
    </ToggleGroup>
  )
}

/**
 * The 2D comparison: plots the models on two metrics and draws them as bars or a scatter.
 * It opens on bars where every effort of a model shares one metric, otherwise the scatter.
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
  examples?: ChartExamples
}) {
  const info = useProvidersInfo()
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
  // The reader's choice holds for this pair of metrics; a new pair starts from the
  // view that suits it.
  const metricsKey = `${xMetric}/${yMetric}`
  const [choices, setChoices] = useState<Record<string, ChartView>>({})

  if (data.points.length === 0) {
    return <DataState className={CHART_FRAME_CLASS} title="No models have both selected metrics" />
  }

  // A selected model can still be off the chart for lack of a metric; emphasising it
  // would only dim everything that is plotted.
  const lit = data.series.some((series) => series.points[0]?.model.model === highlight)
    ? highlight
    : null
  const view: ChartView = choices[metricsKey] ?? (flat == null ? "scatter" : "bars")
  const frame = { data, sources: plotSources, highlight: lit, getShareLink, examples }
  const viewSwitch = (
    <ViewSwitch
      view={view}
      onChange={(next) => setChoices((previous) => ({ ...previous, [metricsKey]: next }))}
    />
  )

  // Groups line up along the shared metric where there is one, otherwise along the x axis,
  // so the bars measure the y metric as the scatter's heights do.
  return view === "bars" ? (
    <BarChart {...frame} flat={flat ?? "x"} controls={viewSwitch} />
  ) : (
    <ScatterChart {...frame} onLogMetricChange={onLogMetricChange} controls={viewSwitch} />
  )
}
