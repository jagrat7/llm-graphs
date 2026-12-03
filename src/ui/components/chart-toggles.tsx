import type { ProviderName } from "#/server/api"
import type { PlotData } from "#/ui/lib/comparison-plot-data"
import type { Metric } from "#/ui/lib/metrics"

import { Toggle } from "#/ui/components/ui/toggle"
import { PARETO_STYLE } from "#/ui/lib/chart-marks"
import { metricPresentation } from "#/ui/lib/metrics"
import { useProvidersInfo } from "#/ui/lib/use-providers-info"

/**
 * The toolbar toggles' look: on, they take a firmer fill and full-strength text than the
 * toggle's muted default, so their state reads at a glance.
 */
const TOOLBAR_TOGGLE_CLASS =
  "text-muted-foreground aria-pressed:bg-foreground/12 aria-pressed:text-foreground gap-1.5"
/** Swatches stay dim until their toggle is on. */
const TOOLBAR_SWATCH_CLASS =
  "size-auto overflow-visible opacity-40 transition-opacity group-aria-pressed/toggle:opacity-100"

/** A small dashed line with a bend, as the toggle's key. */
const FRONTIER_SWATCH = "M2 11 L7 4 L18 2"

/**
 * Shows or hides the frontier, and doubles as its key: the swatch names the dashed
 * line, which would otherwise read as one more model's run. On, it takes a firmer fill
 * and full-strength text than the toggle's muted default, so its state reads at a glance.
 */
export function FrontierToggle({
  pressed,
  onPressedChange,
}: {
  pressed: boolean
  onPressedChange: (pressed: boolean) => void
}) {
  return (
    <Toggle
      size="sm"
      pressed={pressed}
      onPressedChange={(next) => onPressedChange(next)}
      className={TOOLBAR_TOGGLE_CLASS}
    >
      <svg
        aria-hidden="true"
        width="20"
        height="13"
        viewBox="0 0 20 13"
        // `size-auto` opts out of the toggle's square icon size, keeping the swatch wide.
        className={TOOLBAR_SWATCH_CLASS}
        fill="none"
        strokeLinecap="round"
      >
        <path
          d={FRONTIER_SWATCH}
          stroke={PARETO_STYLE.stroke}
          strokeWidth={PARETO_STYLE.strokeWidth}
          strokeDasharray="3.5 3"
        />
      </svg>
      Pareto frontier
    </Toggle>
  )
}

/** Ruler ticks that close up along the line, as on one decade of a log axis. */
const LOG_SWATCH = "M2 2 V11 M10 5 V11 M14.5 5 V11 M17 5 V11 M18.5 2 V11"

/**
 * Puts one axis on a log scale or back. It starts linear, and names the metric rather
 * than the axis, since the views lay a metric out on whichever side suits them.
 */
function LogToggle({
  metric,
  label,
  pressed,
  onPressedChange,
}: {
  metric: Metric
  label: string
  pressed: boolean
  onPressedChange: (pressed: boolean) => void
}) {
  return (
    <Toggle
      size="sm"
      pressed={pressed}
      onPressedChange={(next) => onPressedChange(next)}
      aria-label={`Log scale for ${label}`}
      data-metric={metric}
      className={TOOLBAR_TOGGLE_CLASS}
    >
      <svg
        aria-hidden="true"
        width="20"
        height="13"
        viewBox="0 0 20 13"
        className={TOOLBAR_SWATCH_CLASS}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.25}
        strokeLinecap="round"
      >
        <path d={LOG_SWATCH} />
      </svg>
      Log {label.charAt(0).toLowerCase() + label.slice(1)}
    </Toggle>
  )
}

/** A log switch for each axis whose metric can go log. */
export function LogToggles({
  data,
  sources,
  onLogMetricChange,
}: {
  data: PlotData
  sources: Record<"x" | "y", ProviderName | null>
  onLogMetricChange: (metric: Metric, log: boolean) => void
}) {
  const info = useProvidersInfo()

  return (["x", "y"] as const)
    .filter((axis) => data.logAllowed[axis])
    .map((axis) => (
      <LogToggle
        key={axis}
        metric={data.metrics[axis]!}
        label={metricPresentation(data.metrics[axis]!, sources[axis], info).label}
        pressed={data.scales[axis] === "log"}
        onPressedChange={(next) => onLogMetricChange(data.metrics[axis]!, next)}
      />
    ))
}
