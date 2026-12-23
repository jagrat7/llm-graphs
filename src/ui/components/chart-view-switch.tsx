import { RiBarChartGroupedLine, RiBubbleChartLine, RiCrosshair2Line } from "@remixicon/react"

import type { ChartView } from "#/ui/lib/chart-views"

import { ToggleGroup, ToggleGroupItem } from "#/ui/components/ui/toggle-group"
import { isChartView } from "#/ui/lib/chart-views"

const VIEW_OPTIONS = [
  { view: "scatter", label: "Scatter", Icon: RiBubbleChartLine },
  { view: "bars", label: "Bars", Icon: RiBarChartGroupedLine },
  { view: "quadrant", label: "Quadrant", Icon: RiCrosshair2Line },
] as const

/**
 * Ghost icons, as the toolbar's other buttons are: muted at rest, and the pick held by the
 * same fill hover gives, as a toolbar toggle is when on. The name is the icon's label and title,
 * and a phone shows it beside the icon, or alone where the row is too narrow for both. A phone
 * zoomed in past that has room for the icons only.
 */
const VIEW_ITEM_CLASS =
  "size-8 px-0 max-sm:h-control-sm max-sm:w-auto max-sm:gap-1.5 max-sm:px-2 max-[18rem]:min-w-0 text-muted-foreground hover:bg-foreground/12 hover:text-foreground aria-pressed:bg-foreground/12 aria-pressed:text-foreground"

/** Redraws the 2D chart as another kind of graph, from the middle of its toolbar. */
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
      spacing={1}
      value={[view]}
      onValueChange={(values) => {
        const next = values[0]

        if (isChartView(next)) onChange(next)
      }}
    >
      {VIEW_OPTIONS.map(({ view: option, label, Icon }) => (
        <ToggleGroupItem
          key={option}
          value={option}
          aria-label={label}
          title={label}
          className={VIEW_ITEM_CLASS}
        >
          <Icon aria-hidden="true" className="size-4 max-[22.5rem]:hidden max-[18rem]:block" />
          <span className="max-[18rem]:hidden sm:hidden">{label}</span>
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
