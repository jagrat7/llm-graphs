import { RiArrowUpDownLine } from "@remixicon/react"
import { Fragment } from "react"

import type { Axis } from "#/ui/components/metric-select"
import type { Metric } from "#/ui/lib/metrics"
import type { ProviderName } from "#/server/api"
import type { CategoryKey } from "#/ui/lib/category-graphs"

import { MetricSelect } from "#/ui/components/metric-select"
import { SourceSelect } from "#/ui/components/source-select"
import { Button } from "#/ui/components/ui/button"
import { Separator } from "#/ui/components/ui/separator"
import { Tooltip, TooltipContent, TooltipTrigger } from "#/ui/components/ui/tooltip"
import { METRICS } from "#/ui/lib/metrics"
import { cn } from "#/ui/lib/utils"

export const AXIS_KEYS = ["x", "y", "z"] as const

export type AxisKey = (typeof AXIS_KEYS)[number]

const AXIS_LABELS: Record<AxisKey, Axis> = { x: "X", y: "Y", z: "Z" }
/** An empty `metric` is the unfilled Z slot that offers the third dimension. */
export type AxisSetting = { metric: Metric | null; source: ProviderName | null }
export type AxisState = Record<AxisKey, AxisSetting>

/** Ink and weight make the axis letters a structural spine; size keeps them under the metric. */
const AXIS_LABEL_CLASS = "text-foreground text-control font-semibold"

/**
 * A swap is a hinge between two adjacent rows, so each button spans both and
 * centres on the edge they share — which is exactly the space the axis letters
 * leave empty. Both live in one rail: letters at its outer edge, hinges pushed
 * up against the fields they trade, so neither costs the rows a column of its
 * own. Only neighbours trade places: X↔Y always, and Y↔Z once the depth axis is
 * filled. Tailwind needs the row start spelled out.
 */
const SWAP_PAIRS = [
  { from: "x", to: "y", rowStartClass: "row-start-1" },
  { from: "y", to: "z", rowStartClass: "row-start-2" },
] as const satisfies ReadonlyArray<{ from: AxisKey; to: AxisKey; rowStartClass: string }>

/** Letters and hinges contest the rail, so every cell states its row outright. */
const AXIS_ROW_START_CLASSES = ["row-start-1", "row-start-2", "row-start-3"] as const

/**
 * In the phone's sheet each axis takes two lines, its metric over its benchmark, so neither name
 * is cut. The benchmark's line leaves the rail free under the letter, and the hinge to the next
 * axis takes it.
 */
const SHEET_METRIC_ROW_CLASSES = ["row-start-1", "row-start-3", "row-start-5"] as const
const SHEET_SOURCE_ROW_CLASSES = ["row-start-2", "row-start-4", "row-start-6"] as const

type AxisFieldsProps = {
  axes: AxisState
  onAxisChange: (axis: AxisKey, change: Partial<AxisSetting>) => void
  onSwapAxes: (first: AxisKey, second: AxisKey) => void
  disabled?: boolean
  unavailableMetrics?: Partial<Record<AxisKey, ReadonlyArray<Metric>>>
  /** The open graph chips. Their categories hold the Y benchmarks on offer. */
  graphs?: ReadonlyArray<CategoryKey>
}

/** The axes beside the model picker, over the chart. On a phone they live in the Axes sheet. */
export function AxisControls({
  children,
  ...fields
}: AxisFieldsProps & {
  /** The strip's right-hand side — the model picker in practice. */
  children?: React.ReactNode
}) {
  return (
    // Side by side, the two halves are equal columns either side of the divider. The grid
    // fits its content, so both columns take the wider side's width (the axes': the picker's
    // chips contain their own size and ask for none) and the strip stays symmetric about the
    // divider, centred over the chart. The row stretches the picker to the axes' height, so
    // neither pushes the chart down on its own. A phone puts the picker alone under the chart
    // instead, so the plot opens at the top of the screen.
    <div className="mx-auto mb-6 flex w-full max-w-lg flex-col gap-3 max-sm:col-span-2 max-sm:row-start-5 max-sm:mt-1 max-sm:mb-0 min-[56rem]:grid min-[56rem]:w-fit min-[56rem]:max-w-none min-[56rem]:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] min-[56rem]:gap-4">
      <AxisFields layout="strip" {...fields} />

      {/* Orientation is a prop rather than a class, so the stacked and side-by-side
          rules each need their own separator; only one is ever in the tree. */}
      <Separator className="max-sm:hidden min-[56rem]:hidden" />
      <Separator orientation="vertical" className="hidden self-stretch min-[56rem]:block" />

      {children}
    </div>
  )
}

/** Each axis's metric and benchmark, with the swaps between neighbours. */
export function AxisFields({
  layout,
  axes,
  onAxisChange,
  onSwapAxes,
  disabled = false,
  unavailableMetrics,
  graphs = [],
}: AxisFieldsProps & { layout: "strip" | "sheet" }) {
  const inSheet = layout === "sheet"
  const used = AXIS_KEYS.map((key) => axes[key].metric).filter(
    (metric): metric is Metric => metric != null,
  )
  const hasSpareMetric = METRICS.some(
    (metric) => !used.includes(metric) && !unavailableMetrics?.z?.includes(metric),
  )

  return (
    // Every cell names its own column, so a row can drop its source mark and the
    // rail can carry letters and hinges at once. Slack belongs to the source
    // column, not the metric one: metric names are short and fixed, provider
    // names are long and varied. Letting the metric track take the row instead
    // balloons three selects into the widest thing on the page — which is what
    // made the strip read as lopsided against the picker — while the attribution
    // that actually needs the room truncates. The metric ceiling fits the longest
    // metric plus the Z row's remove button, so that row never spills into "via".
    // The source column hugs its widest name, so the divider follows the
    // labels instead of leaving a hole before the picker, and the picker's column
    // matches it. Stacked, the strip is wider than the rows, so they centre in it
    // rather than leaving the spare width on the right.
    <div
      className={
        inSheet
          ? "grid grid-cols-[--spacing(11)_minmax(0,1fr)] items-center"
          : "grid flex-1 grid-cols-[--spacing(6)_minmax(--spacing(32),--spacing(50))_minmax(0,max-content)] items-center justify-center gap-x-2 gap-y-1.5 max-sm:hidden min-[56rem]:min-w-0 min-[56rem]:flex-initial min-[56rem]:justify-start"
      }
    >
      {AXIS_KEYS.map((key, index) => {
        const { metric, source } = axes[key]
        const swap = SWAP_PAIRS.find((pair) => pair.from === key)
        const rowStartClass = (inSheet ? SHEET_METRIC_ROW_CLASSES : AXIS_ROW_START_CLASSES)[index]

        return (
          <Fragment key={key}>
            <AxisRow
              axis={AXIS_LABELS[key]}
              rowStartClass={rowStartClass}
              sourceClass={
                inSheet
                  ? cn("col-start-2 mb-2", SHEET_SOURCE_ROW_CLASSES[index])
                  : cn("col-start-3", rowStartClass)
              }
              metric={metric}
              source={source}
              // The chip follows the Y benchmark, so only Y's choices could leave the open ones.
              graphs={key === "y" ? graphs : []}
              unavailable={[
                ...used.filter((candidate) => candidate !== metric),
                ...(unavailableMetrics?.[key] ?? []),
              ]}
              onMetricChange={(next) => onAxisChange(key, { metric: next })}
              onSourceChange={(next) => onAxisChange(key, { source: next })}
              onRemove={
                key === "z" && metric != null
                  ? () => onAxisChange(key, { metric: null })
                  : undefined
              }
              disabled={disabled || (metric == null && !hasSpareMetric)}
            />
            {swap && metric != null && axes[swap.to].metric != null ? (
              <SwapAxesButton
                first={AXIS_LABELS[swap.from]}
                second={AXIS_LABELS[swap.to]}
                className={
                  inSheet
                    ? cn(
                        "w-control-lg -ms-4 mb-2 justify-self-start",
                        SHEET_SOURCE_ROW_CLASSES[index],
                      )
                    : cn("row-span-2 w-6 justify-self-end", swap.rowStartClass)
                }
                onSwap={() => onSwapAxes(swap.from, swap.to)}
                disabled={disabled}
              />
            ) : null}
          </Fragment>
        )
      })}
    </div>
  )
}

function SwapAxesButton({
  first,
  second,
  className,
  onSwap,
  disabled,
}: {
  first: Axis
  second: Axis
  className: string
  onSwap: () => void
  disabled: boolean
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onSwap}
            aria-label={`Swap the ${first} and ${second} axes`}
            disabled={disabled}
            // The rail is a fixed column, so only the hinge's height follows the pointer.
            className={cn("text-muted-foreground h-control-lg col-start-1", className)}
          >
            <RiArrowUpDownLine aria-hidden="true" />
          </Button>
        }
      />
      <TooltipContent>
        Swap {first} and {second}
      </TooltipContent>
    </Tooltip>
  )
}

function AxisRow({
  axis,
  rowStartClass,
  sourceClass,
  metric,
  source,
  graphs,
  unavailable,
  onMetricChange,
  onSourceChange,
  onRemove,
  disabled,
}: {
  axis: Axis
  rowStartClass: string
  sourceClass: string
  metric: Metric | null
  source: ProviderName | null
  graphs: ReadonlyArray<CategoryKey>
  unavailable: ReadonlyArray<Metric>
  onMetricChange: (metric: Metric) => void
  onSourceChange: (source: ProviderName) => void
  onRemove?: () => void
  disabled: boolean
}) {
  return (
    <>
      {/* Shares the rail with the hinges, which reach past the row on touch —
          `relative` keeps the letter over their press fill rather than under it. */}
      <span
        aria-hidden="true"
        className={cn("relative col-start-1 justify-self-start", rowStartClass, AXIS_LABEL_CLASS)}
      >
        {axis}
      </span>
      <MetricSelect
        axis={axis}
        value={metric}
        onChange={onMetricChange}
        onRemove={onRemove}
        unavailable={unavailable}
        className={cn("col-start-2 min-w-32", rowStartClass)}
        disabled={disabled}
      />
      {metric != null && source != null ? (
        <SourceSelect
          axis={axis}
          metric={metric}
          value={source}
          onChange={onSourceChange}
          graphs={graphs}
          className={sourceClass}
          disabled={disabled}
        />
      ) : null}
    </>
  )
}
