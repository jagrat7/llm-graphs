import type { SceneLabel, SceneNode } from "@tanstack/charts"

import { createMark, defineChart } from "@tanstack/charts"

import type { ProviderName, ProvidersInfo } from "#/server/api"
import type { ChartArea } from "#/ui/lib/chart-marks"
import type { PlotData, PlotPoint } from "#/ui/lib/comparison-plot-data"

import { markerHalf, modelLabelsMark, modelRunsMark, positionsOf } from "#/ui/lib/chart-marks"
import { CHART_AXIS_TITLE_SIZE, CHART_GRID_MINOR_OPACITY, CHART_THEME } from "#/ui/lib/chart-styles"
import { chartTooltip } from "#/ui/lib/chart-tooltip"
import { buildPlotData } from "#/ui/lib/comparison-plot-data"
import { METRIC_CONFIG } from "#/ui/lib/metrics"
import {
  boxesOverlap,
  LABEL_WIDTH_RATIO,
  markerBoxes,
  type LabelBounds,
} from "#/ui/lib/plot-labels"
import { paddedScale } from "#/ui/lib/scatter-definition"

/** Ring drawn around the active marker; clears a logo's box with a little air. */
const FOCUS_RING_RADIUS = 13

/** The words at the four tips of the cross: each axis's low and high end. */
type QuadrantEnds = Record<"x" | "y", { low: string; high: string }>

const QUADRANT_WORD_SIZE = CHART_AXIS_TITLE_SIZE
/** The words' own class: they keep the point labels' halo, but stay on a phone. */
const CHART_QUADRANT_LABEL_CLASS = "chart-quadrant-label"
/** Space between a word and the line or plot edge it sits against. */
const QUADRANT_WORD_INSET = 8
/** How far an arrowhead's barbs reach back along the axis, and out to either side. */
const QUADRANT_ARROW_LENGTH = 7
const QUADRANT_ARROW_SPREAD = 4
const QUADRANT_AXIS_STYLE = {
  stroke: "var(--foreground)",
  strokeOpacity: 0.6,
  strokeWidth: 1.25,
} as const

/** Equal bands each half of an axis splits into, so every gridline lines up with the cross. */
const QUADRANT_BANDS = 4
const QUADRANT_GRID_STYLE = {
  stroke: "var(--border)",
  strokeOpacity: CHART_GRID_MINOR_OPACITY,
  strokeWidth: 1,
} as const

type QuadrantWord = {
  key: string
  text: string
  x: number
  y: number
  anchor: "start" | "end"
  box: LabelBounds
}

/** The cross's two lines, for names to keep off. */
function crossLines({ x, y, width, height }: ChartArea) {
  const center = { x: x + width / 2, y: y + height / 2 }

  return [
    { key: "x", from: { x, y: center.y }, to: { x: x + width, y: center.y } },
    { key: "y", from: { x: center.x, y }, to: { x: center.x, y: y + height } },
  ]
}

/** How far a word slides in from its tip, in steps, while a marker sits on every nearer place. */
const QUADRANT_WORD_SLIDES = [0, 16, 32, 48, 64]

/**
 * Where the cross and its words sit: the axes meet in the middle of the plot, the vertical
 * axis's words hang beside its top and bottom, and the horizontal axis's ride above its ends.
 * A word a marker would cover crosses to the axis's other side, or else slides in from the tip.
 */
function quadrantLayout(chart: ChartArea, ends: QuadrantEnds, markers: ReadonlyArray<LabelBounds>) {
  const centerX = chart.x + chart.width / 2
  const centerY = chart.y + chart.height / 2
  const right = chart.x + chart.width
  const bottom = chart.y + chart.height
  const inset = QUADRANT_WORD_INSET
  const size = QUADRANT_WORD_SIZE
  const under = size + inset - 2
  const word = (
    key: string,
    text: string,
    places: (slide: number) => ReadonlyArray<[x: number, y: number, anchor: "start" | "end"]>,
  ): QuadrantWord => {
    const width = text.length * size * LABEL_WIDTH_RATIO
    const spots = QUADRANT_WORD_SLIDES.flatMap(places).map(([x, y, anchor]) => {
      const left = anchor === "start" ? x : x - width

      return {
        key,
        text,
        x,
        y,
        anchor,
        box: { left, right: left + width, top: y - size, bottom: y + 3 },
      }
    })

    return (
      spots.find(({ box }) => !markers.some((marker) => boxesOverlap(box, marker, 1))) ?? spots[0]
    )
  }

  return {
    centerX,
    centerY,
    words: [
      word("up", ends.y.high, (slide) => [
        [centerX + inset, chart.y + size + 2 + slide, "start"],
        [centerX - inset, chart.y + size + 2 + slide, "end"],
      ]),
      word("down", ends.y.low, (slide) => [
        [centerX + inset, bottom - inset - slide, "start"],
        [centerX - inset, bottom - inset - slide, "end"],
      ]),
      word("left", ends.x.low, (slide) => [
        [chart.x + inset + slide, centerY - inset, "start"],
        [chart.x + inset + slide, centerY + under, "start"],
      ]),
      word("right", ends.x.high, (slide) => [
        [right - inset - slide, centerY - inset, "end"],
        [right - inset - slide, centerY + under, "end"],
      ]),
    ],
  }
}

/**
 * The cross: both axes drawn through the middle of the plot, with an arrowhead and a plain
 * word at each tip, so each corner reads as a kind of model, over faint gridlines that split
 * each quadrant into equal bands.
 */
function quadrantMark(data: PlotData, ends: QuadrantEnds) {
  return createMark<PlotPoint, number, number>(({ markIndex }) => {
    const id = `quadrant-${markIndex}`

    return {
      id,
      channels: {
        x: { scale: "x", values: [] },
        y: { scale: "y", values: [] },
      },
      render(context) {
        const { chart } = context
        const markers = markerBoxes(data.points, positionsOf(data, context), markerHalf)
        const { centerX, centerY, words } = quadrantLayout(chart, ends, markers)
        const reach = QUADRANT_ARROW_LENGTH
        const spread = QUADRANT_ARROW_SPREAD
        const right = chart.x + chart.width
        const bottom = chart.y + chart.height
        // Laid out from the cross, not from the values: the plot has no ticks to line up with.
        const bands = Array.from({ length: QUADRANT_BANDS * 2 - 1 }, (_, index) => index + 1)
          .filter((band) => band !== QUADRANT_BANDS)
          .map((band) => band / (QUADRANT_BANDS * 2))
        // Drawn as polylines rather than arrow glyphs, which fall back to a smaller font.
        const arrows: Record<string, ReadonlyArray<readonly [number, number]>> = {
          up: [
            [centerX - spread, chart.y + reach],
            [centerX, chart.y],
            [centerX + spread, chart.y + reach],
          ],
          down: [
            [centerX - spread, bottom - reach],
            [centerX, bottom],
            [centerX + spread, bottom - reach],
          ],
          left: [
            [chart.x + reach, centerY - spread],
            [chart.x, centerY],
            [chart.x + reach, centerY + spread],
          ],
          right: [
            [right - reach, centerY - spread],
            [right, centerY],
            [right - reach, centerY + spread],
          ],
        }

        return {
          nodes: [
            {
              kind: "group",
              key: id,
              ariaHidden: true,
              children: [
                ...bands.flatMap(
                  (share): Array<SceneNode> => [
                    {
                      kind: "rule",
                      key: `${id}:grid:x:${share}`,
                      x1: chart.x + share * chart.width,
                      y1: chart.y,
                      x2: chart.x + share * chart.width,
                      y2: bottom,
                      style: QUADRANT_GRID_STYLE,
                    },
                    {
                      kind: "rule",
                      key: `${id}:grid:y:${share}`,
                      x1: chart.x,
                      y1: chart.y + share * chart.height,
                      x2: right,
                      y2: chart.y + share * chart.height,
                      style: QUADRANT_GRID_STYLE,
                    },
                  ],
                ),
                {
                  kind: "rule",
                  key: `${id}:x`,
                  x1: chart.x,
                  y1: centerY,
                  x2: chart.x + chart.width,
                  y2: centerY,
                  style: QUADRANT_AXIS_STYLE,
                },
                {
                  kind: "rule",
                  key: `${id}:y`,
                  x1: centerX,
                  y1: chart.y,
                  x2: centerX,
                  y2: chart.y + chart.height,
                  style: QUADRANT_AXIS_STYLE,
                },
                ...Object.entries(arrows).map(
                  ([tip, points]): SceneNode => ({
                    kind: "polyline",
                    key: `${id}:arrow:${tip}`,
                    points,
                    style: {
                      ...QUADRANT_AXIS_STYLE,
                      fill: "none",
                      lineCap: "round",
                      lineJoin: "round",
                    },
                  }),
                ),
                ...words.map(
                  (word): SceneLabel => ({
                    kind: "label",
                    key: `${id}:${word.key}`,
                    className: CHART_QUADRANT_LABEL_CLASS,
                    x: word.x,
                    y: word.y,
                    text: word.text,
                    anchor: word.anchor,
                    fontSize: QUADRANT_WORD_SIZE,
                    fontWeight: 600,
                    style: { fill: "var(--foreground)" },
                  }),
                ),
              ],
            },
          ],
        }
      },
    }
  })
}

/**
 * The effort that stands for its model: the best one on the first axis, y before x, whose
 * metric has a better end, such as the highest score. With no such metric, the top effort.
 */
function bestPoint(data: PlotData, points: ReadonlyArray<PlotPoint>) {
  const judged = (["y", "x"] as const).find((axis) => METRIC_CONFIG[data.metrics[axis]!].better)

  return points.reduce((best, point) => {
    if (judged == null) return point.model.effortOrder > best.model.effortOrder ? point : best

    const sign = METRIC_CONFIG[data.metrics[judged]!].better === "higher" ? 1 : -1

    return sign * (point.values[judged] - best.values[judged]) > 0 ? point : best
  })
}

/** The chart's data cut down to one point per model, its best effort. */
export function bestEffortData(data: PlotData): PlotData {
  return buildPlotData(
    data.series.map((series) => bestPoint(data, series.points).model),
    { x: data.metrics.x!, y: data.metrics.y! },
    { x: data.logAllowed.x, y: data.logAllowed.y },
    { x: data.scales.x, y: data.scales.y },
  )
}

/**
 * The 2D comparison as quadrants: one point per model, both axes crossing in the middle of
 * the plot, and each metric's plain words at the tips in place of axis titles and ticks, so
 * each corner reads as a kind of model. Pass it `bestEffortData`.
 */
export function quadrantDefinition(
  data: PlotData,
  {
    highlight,
    info,
    logoClass,
    sources,
    pinnable = false,
    reach = 0,
  }: {
    highlight: string | null
    info: ProvidersInfo
    logoClass: Map<string, string>
    sources: Record<"x" | "y", ProviderName | null>
    pinnable?: boolean
    /** How far past a mark the pointer still inspects it; see `usePointReach`. */
    reach?: number
  },
) {
  const ends = { x: METRIC_CONFIG[data.metrics.x!].ends, y: METRIC_CONFIG[data.metrics.y!].ends }

  return defineChart({
    marks: [
      quadrantMark(data, ends),
      modelRunsMark(data, { highlight, logoClass }),
      modelLabelsMark(
        data,
        { highlight },
        {
          efforts: false,
          obstacles: (chart, positions) =>
            quadrantLayout(chart, ends, markerBoxes(data.points, positions, markerHalf)).words.map(
              (word) => word.box,
            ),
          rules: crossLines,
        },
      ),
    ],
    scales: {
      x: { scale: paddedScale(data, "x"), nice: false, grid: false, axis: false },
      y: { scale: paddedScale(data, "y"), nice: false, grid: false, axis: false },
    },
    theme: CHART_THEME,
    focusRing: { radius: FOCUS_RING_RADIUS, strokeWidth: 1.5, fill: "none" },
    maxFocusDistance: reach,
    svgAnimation: true,
    tooltip: chartTooltip(data, sources, info, pinnable),
  })
}
