import { useMemo } from "react"

import type { PlotData } from "#/ui/lib/comparison-plot-data"

import { ChartFrame, useLogoClass, type ChartViewProps } from "#/ui/components/chart-frame"
import { barDefinition, barsMinWidth, phoneBarsMinWidth } from "#/ui/lib/bar-definition"
import { barAxisDescription } from "#/ui/lib/chart-axes"
import { formatMetric } from "#/ui/lib/metrics"
import { usePointReach } from "#/ui/lib/use-point-reach"
import { useProvidersInfo } from "#/ui/lib/use-providers-info"
import { usePhoneLayout } from "#/ui/lib/viewport"

function describeBars(data: PlotData) {
  const modelNoun = data.modelCount === 1 ? "model" : "models"
  const groupNoun = data.series.length === 1 ? "group" : "groups"

  return `Bar chart of ${data.modelCount} ${modelNoun} in ${data.series.length} ${groupNoun}, one per model configuration, with one bar per effort sized by the other metric. Use arrow keys to move between bars.`
}

/**
 * One group of bars per model, ordered along the grouping axis, with one bar per effort as
 * tall as the other metric. Bars stand on zero and groups have no scale, so neither axis
 * goes log here.
 */
export function BarChart({
  data,
  sources,
  highlight,
  flat,
  ...frame
}: ChartViewProps & {
  /** The axis the groups are ordered along, usually one each model's efforts share. */
  flat: "x" | "y"
}) {
  const info = useProvidersInfo()
  const logoClass = useLogoClass(data)
  const pinnable = frame.examples != null
  const reach = usePointReach()
  const phone = usePhoneLayout()
  const plot = useMemo(() => {
    const spread = flat === "x" ? "y" : "x"
    // Bars keep a readable width on a narrow screen, which scrolls sideways to reach them.
    const minWidth = phone
      ? phoneBarsMinWidth(data, spread, (value) =>
          formatMetric(value, data.metrics[spread]!, sources[spread], info),
        )
      : barsMinWidth(data)

    return {
      definition: barDefinition(data, {
        highlight,
        info,
        logoClass,
        sources,
        pinnable,
        reach,
        flat,
        minWidth,
        phone,
      }),
      label: describeBars(data),
      description: barAxisDescription(data, flat, sources, info),
      minWidth,
      reveal: phone
        ? data.series.find((series) => series.points[0]?.model.model === highlight)?.key
        : undefined,
    }
  }, [data, highlight, info, logoClass, sources, pinnable, reach, flat, phone])

  return <ChartFrame {...frame} data={data} sources={sources} logoClass={logoClass} plot={plot} />
}
