import type { ChartMark } from "@tanstack/charts"

import { defineChart } from "@tanstack/charts"
import { scaleLinear } from "@tanstack/charts/scales/linear"
import { scaleLog } from "d3-scale"

import type { PlotData, PlotPoint } from "#/ui/lib/comparison-plot-data"
import type { ChartArea } from "#/ui/lib/chart-marks"
import type { LabelBounds } from "#/ui/lib/plot-labels"
import type { ProviderName, ProvidersInfo } from "#/server/api"

import {
  modelLabelsMark,
  modelRunsMark,
  paperRulingsMark,
  paretoFrontierMark,
  placeholderMark,
  pointGuidesMark,
} from "#/ui/lib/chart-marks"
import { CHART_GRID_MINOR_OPACITY, CHART_GRID_OPACITY, CHART_THEME } from "#/ui/lib/chart-styles"
import { axisPresentation } from "#/ui/lib/chart-axes"
import { chartTooltip } from "#/ui/lib/chart-tooltip"
import { metricTicks, padDomain } from "#/ui/lib/comparison-plot-data"
import { formatMetric, metricAxisLabel } from "#/ui/lib/metrics"
import { drawnFrontier } from "#/ui/lib/pareto"

const DOMAIN_PAD = 0.08
/** Minimum pixels between ticks — larger spacing means fewer, calmer axis markers. */
const TICK_SPACING_X = 220
const TICK_SPACING_Y = 120
/** Interval counts for axes that pick their own steps: durations and log axes. */
const TICK_INTERVALS = { x: 5, y: 4 }
const GRID_OPACITY = { x: CHART_GRID_MINOR_OPACITY, y: CHART_GRID_OPACITY }
/** Ring drawn around the active marker; clears a logo's box with a little air. */
const FOCUS_RING_RADIUS = 13

export type ScatterOptions = {
  highlight: string | null
  info: ProvidersInfo
  logoClass: Map<string, string>
  sources: Record<"x" | "y", ProviderName | null>
  /** Whether to draw the Pareto frontier, where the metrics have one. */
  frontier?: boolean
  /** Whether to rule graph paper between the gridlines. */
  paperGrid?: boolean
}

/**
 * What the scatter is made of, for charts that plot the same points: the marks around one
 * free slot over the gridlines, each axis's scale and its ticks and title, and how the chart
 * answers the pointer. A drawn frontier mutes every variant off it.
 */
export function scatterParts(
  data: PlotData,
  { highlight, info, logoClass, sources, frontier = true, paperGrid = true }: ScatterOptions,
) {
  const domains = {
    x: padDomain(data.domains.x, DOMAIN_PAD, data.scales.x),
    y: padDomain(data.domains.y, DOMAIN_PAD, data.scales.y),
  }
  // Duration and log axes keep their padded domain: niced 1-2-5 bounds would fall
  // between their ticks.
  const ownTicks = (axis: "x" | "y") =>
    data.metrics[axis] === "duration" || data.scales[axis] === "log"
      ? metricTicks(data.metrics[axis], domains[axis], TICK_INTERVALS[axis], data.scales[axis])
      : undefined
  const ticks = { x: ownTicks("x"), y: ownTicks("y") }
  const front = frontier ? drawnFrontier(data) : []
  const onFront = front.length > 0 ? new Set(front.map((point) => point.id)) : undefined

  return {
    /**
     * Dashed guides to both axes for the active point, the frontier, each model's effort
     * run, then the model names on top, which steer clear of the slot's own boxes.
     */
    marks: (
      slot: ChartMark<PlotPoint, number, number> = placeholderMark(),
      obstacles?: (chart: ChartArea) => ReadonlyArray<LabelBounds>,
    ) => [
      paperRulingsMark(paperGrid),
      slot,
      pointGuidesMark(data),
      // Always present, empty when hidden or when the metrics do not trade off, so the
      // marks after it keep their keys and animate across either change.
      paretoFrontierMark(data, front),
      modelRunsMark(data, { highlight, frontier: onFront, logoClass }),
      modelLabelsMark(data, { highlight, frontier: onFront }, obstacles),
    ],
    scale: (axis: "x" | "y") => ({
      scale:
        data.scales[axis] === "log"
          ? scaleLog().domain([domains[axis].min, domains[axis].max])
          : scaleLinear().domain([domains[axis].min, domains[axis].max]),
      nice: ticks[axis] == null,
      grid: { stroke: "var(--border)", strokeOpacity: GRID_OPACITY[axis] },
    }),
    axis: (axis: "x" | "y") =>
      axisPresentation(
        metricAxisLabel(data.metrics[axis]!, sources[axis], info, data.scales[axis]),
        (value: number) => formatMetric(value, data.metrics[axis]!, sources[axis], info),
        axis === "x" ? TICK_SPACING_X : TICK_SPACING_Y,
        ticks[axis],
      ),
    interaction: {
      theme: CHART_THEME,
      focusRing: { radius: FOCUS_RING_RADIUS, strokeWidth: 1.5, fill: "none" },
      // Inspect only what is under the pointer: a marker's own dot or logo box, no reach.
      maxFocusDistance: 0,
      svgAnimation: true,
      tooltip: chartTooltip(data, sources, info),
    },
  }
}

/** The 2D comparison as a TanStack Charts definition: the scatter with both axes titled. */
export function scatterDefinition(data: PlotData, options: ScatterOptions) {
  const parts = scatterParts(data, options)

  return defineChart({
    marks: parts.marks(),
    scales: {
      x: { ...parts.scale("x"), axis: parts.axis("x") },
      y: { ...parts.scale("y"), axis: parts.axis("y") },
    },
    ...parts.interaction,
  })
}
