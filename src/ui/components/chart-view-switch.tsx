import { RiBarChartGroupedLine, RiBubbleChartLine } from "@remixicon/react"

import type { ChartView } from "#/ui/lib/chart-views"

import { ToggleGroup, ToggleGroupItem } from "#/ui/components/ui/toggle-group"
import { isChartView } from "#/ui/lib/chart-views"

const VIEW_OPTIONS = [
  { view: "scatter", label: "Scatter", Icon: RiBubbleChartLine },
  { view: "bars", label: "Bars", Icon: RiBarChartGroupedLine },
] as const

/** Borderless, so the pick reads by its fill: muted until picked, then firm, as the toolbar's toggles do. */
const VIEW_ITEM_CLASS =
  "h-10 gap-2 px-4 text-sm text-muted-foreground aria-pressed:bg-foreground/12 aria-pressed:text-foreground"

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
      size="lg"
      spacing={1}
      value={[view]}
      onValueChange={(values) => {
        const next = values[0]

        if (isChartView(next)) onChange(next)
      }}
    >
      {VIEW_OPTIONS.map(({ view: option, label, Icon }) => (
        <ToggleGroupItem key={option} value={option} className={VIEW_ITEM_CLASS}>
          <Icon aria-hidden="true" className="size-4.5" />
          {label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
