import { useMemo } from "react"

import type { Metric } from "#/ui/lib/metrics"
import type { PlotData } from "#/ui/lib/comparison-plot-data"

import { ChartFrame, useLogoClass, type ChartViewProps } from "#/ui/components/chart-frame"
import { LogToggles } from "#/ui/components/chart-toggles"
import { axisDescription } from "#/ui/lib/chart-axes"
import { METRIC_CONFIG } from "#/ui/lib/metrics"
import { bestEffortData, quadrantDefinition } from "#/ui/lib/quadrant-definition"
import { usePointReach } from "#/ui/lib/use-point-reach"
import { useProvidersInfo } from "#/ui/lib/use-providers-info"

function describeQuadrants(data: PlotData) {
  const modelNoun = data.series.length === 1 ? "model" : "models"

  return `Quadrant chart of ${data.series.length} ${modelNoun}, each at its best effort. Use arrow keys to move between models.`
}

/** Says where the cross sits and which way each tip points, as the words on it do. */
function describeCross(data: PlotData) {
  const x = METRIC_CONFIG[data.metrics.x!].ends
  const y = METRIC_CONFIG[data.metrics.y!].ends

  return `Both axes cross in the middle of the plot, splitting it into quadrants: left is ${x.low.toLowerCase()}, right is ${x.high.toLowerCase()}, up is ${y.high.toLowerCase()}, down is ${y.low.toLowerCase()}.`
}

/**
 * Each model once, at its best effort, on a plane split into four by both axes crossing in
 * the middle, with each metric's plain words at the tips rather than titles and ticks.
 * The share menu still exports every effort.
 */
export function QuadrantChart({
  data,
  sources,
  highlight,
  onLogMetricChange,
  ...frame
}: ChartViewProps & { onLogMetricChange: (metric: Metric, log: boolean) => void }) {
  const info = useProvidersInfo()
  const logoClass = useLogoClass(data)
  const best = useMemo(() => bestEffortData(data), [data])
  const pinnable = frame.examples != null
  const reach = usePointReach()
  const plot = useMemo(
    () => ({
      definition: quadrantDefinition(best, {
        highlight,
        info,
        logoClass,
        sources,
        pinnable,
        reach,
      }),
      label: describeQuadrants(best),
      description: `${axisDescription(best, sources, info)} ${describeCross(best)}`,
    }),
    [best, highlight, info, logoClass, sources, pinnable, reach],
  )

  return (
    <ChartFrame
      {...frame}
      data={data}
      sources={sources}
      logoClass={logoClass}
      plot={plot}
      controls={<LogToggles data={data} sources={sources} onLogMetricChange={onLogMetricChange} />}
    />
  )
}
