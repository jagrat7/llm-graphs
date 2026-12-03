import { useMemo } from "react"

import type { Metric } from "#/ui/lib/metrics"
import type { PlotPoint } from "#/ui/lib/comparison-plot-data"

import { ChartFrame, useLogoClass, type ChartViewProps } from "#/ui/components/chart-frame"
import { FrontierToggle, LogToggles } from "#/ui/components/chart-toggles"
import { axisDescription } from "#/ui/lib/chart-axes"
import { describePlot } from "#/ui/lib/comparison-plot-data"
import { drawnFrontier } from "#/ui/lib/pareto"
import { scatterDefinition } from "#/ui/lib/scatter-definition"
import { useSetting } from "#/ui/lib/settings"
import { useProvidersInfo } from "#/ui/lib/use-providers-info"

/** A highlighted model wins over the frontier's emphasis, so the description says which fades. */
function describeFrontier(frontier: Array<PlotPoint>, highlighted: string | null) {
  const emphasis =
    highlighted == null
      ? "Variants off it are muted."
      : `${highlighted} is highlighted, so every other model is muted, the frontier's included.`

  return `The dashed line is the Pareto frontier, the effort variants no other variant beats on both axes: ${frontier.map((point) => point.label).join(", ")}. ${emphasis}`
}

/**
 * Every effort of every model on two numeric axes, each model's efforts joined into a run,
 * with the Pareto frontier where the metrics trade off and a log switch per axis.
 */
export function ScatterChart({
  data,
  sources,
  highlight,
  onLogMetricChange,
  controls,
  ...frame
}: ChartViewProps & { onLogMetricChange: (metric: Metric, log: boolean) => void }) {
  const info = useProvidersInfo()
  const logoClass = useLogoClass(data)
  const frontier = useMemo(() => drawnFrontier(data), [data])
  // One switch for every pair of metrics: someone who hides the frontier wants it gone.
  // It is the same setting the header's settings carry, so the choice outlives the visit.
  const [frontierOn, setFrontierOn] = useSetting("paretoFrontier")
  const [paperGrid] = useSetting("paperGrid")
  const hasFrontier = frontier.length > 0
  const pinnable = frame.examples != null
  const plot = useMemo(() => {
    const litLabel =
      data.series.find((series) => series.points[0]?.model.model === highlight)?.label ?? null

    return {
      definition: scatterDefinition(data, {
        highlight,
        info,
        logoClass,
        sources,
        pinnable,
        frontier: frontierOn,
        paperGrid,
      }),
      label: describePlot(data),
      description: [
        axisDescription(data, sources, info),
        hasFrontier && frontierOn && describeFrontier(frontier, litLabel),
      ]
        .filter(Boolean)
        .join(" "),
    }
  }, [
    data,
    highlight,
    info,
    logoClass,
    sources,
    pinnable,
    frontierOn,
    paperGrid,
    hasFrontier,
    frontier,
  ])

  return (
    <ChartFrame
      {...frame}
      data={data}
      sources={sources}
      logoClass={logoClass}
      plot={plot}
      controls={
        <>
          {hasFrontier && <FrontierToggle pressed={frontierOn} onPressedChange={setFrontierOn} />}
          <LogToggles data={data} sources={sources} onLogMetricChange={onLogMetricChange} />
          {controls}
        </>
      }
    />
  )
}
