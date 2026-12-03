import { RiBarChartGroupedLine, RiBubbleChartLine } from "@remixicon/react"

import type { ChartView } from "#/ui/lib/chart-views"

import { ToggleGroup, ToggleGroupItem } from "#/ui/components/ui/toggle-group"
import { isChartView } from "#/ui/lib/chart-views"

const VIEW_OPTIONS = [
  { view: "scatter", label: "Scatter", Icon: RiBubbleChartLine },
  { view: "bars", label: "Bars", Icon: RiBarChartGroupedLine },
] as const

/** Redraws the 2D chart as another kind of graph, from under the plot. */
export function ChartViewSwitch({
  view,
  onChange,
}: {
  view: ChartView
  onChange: (view: ChartView) => void
}) {
  return (
    <ToggleGroup
      aria-label="Chart view"
      size="sm"
      variant="outline"
      spacing={0}
      value={[view]}
      onValueChange={(values) => {
        const next = values[0]

        if (isChartView(next)) onChange(next)
      }}
    >
      {VIEW_OPTIONS.map(({ view: option, label, Icon }) => (
        <ToggleGroupItem key={option} value={option}>
          <Icon aria-hidden="true" />
          {label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
