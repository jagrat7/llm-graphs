import type { SceneLabel, SceneNode } from "@tanstack/charts"

import { createMark, defineChart } from "@tanstack/charts"

import type { PlotData, PlotPoint } from "#/ui/lib/comparison-plot-data"
import type { ChartArea } from "#/ui/lib/chart-marks"
import type { ScatterOptions } from "#/ui/lib/scatter-definition"

import { CHART_AXIS_TITLE_SIZE } from "#/ui/lib/chart-styles"
import { METRIC_CONFIG } from "#/ui/lib/metrics"
import { LABEL_WIDTH_RATIO, type LabelBounds } from "#/ui/lib/plot-labels"
import { scatterParts } from "#/ui/lib/scatter-definition"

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

type QuadrantWord = {
  key: string
  text: string
  x: number
  y: number
  anchor: "start" | "end"
  box: LabelBounds
}

/**
 * Where the cross and its words sit: the axes meet in the middle of the plot, the vertical
 * axis's words hang beside its top and bottom, and the horizontal axis's ride above its ends.
 */
function quadrantLayout(chart: ChartArea, ends: QuadrantEnds) {
  const centerX = chart.x + chart.width / 2
  const centerY = chart.y + chart.height / 2
  const inset = QUADRANT_WORD_INSET
  const size = QUADRANT_WORD_SIZE
  const word = (
    key: string,
    text: string,
    x: number,
    y: number,
    anchor: "start" | "end",
  ): QuadrantWord => {
    const width = text.length * size * LABEL_WIDTH_RATIO
    const left = anchor === "start" ? x : x - width

    return {
      key,
      text,
      x,
      y,
      anchor,
      box: { left, right: left + width, top: y - size, bottom: y + 3 },
    }
  }

  return {
    centerX,
    centerY,
    words: [
      word("up", ends.y.high, centerX + inset, chart.y + size + 2, "start"),
      word("down", ends.y.low, centerX + inset, chart.y + chart.height - inset, "start"),
      word("left", ends.x.low, chart.x + inset, centerY - inset, "start"),
      word("right", ends.x.high, chart.x + chart.width - inset, centerY - inset, "end"),
    ],
  }
}

/**
 * The cross: both axes drawn through the middle of the plot, with an arrowhead and a plain
 * word at each tip, so each corner reads as a kind of model.
 */
function quadrantMark(ends: QuadrantEnds) {
  return createMark<PlotPoint, number, number>(({ markIndex }) => {
    const id = `quadrant-${markIndex}`

    return {
      id,
      channels: {
        x: { scale: "x", values: [] },
        y: { scale: "y", values: [] },
      },
      render({ chart }) {
        const { centerX, centerY, words } = quadrantLayout(chart, ends)
        const reach = QUADRANT_ARROW_LENGTH
        const spread = QUADRANT_ARROW_SPREAD
        const right = chart.x + chart.width
        const bottom = chart.y + chart.height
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
 * The 2D comparison as quadrants: the scatter's points with both axes crossing in the middle
 * of the plot and each metric's plain words at the tips, in place of axis titles and tick
 * values. The cross sits in the scatter's free slot, so the switch between them animates.
 */
export function quadrantDefinition(data: PlotData, options: ScatterOptions) {
  const parts = scatterParts(data, options)
  const ends = { x: METRIC_CONFIG[data.metrics.x!].ends, y: METRIC_CONFIG[data.metrics.y!].ends }

  return defineChart({
    marks: parts.marks(quadrantMark(ends), (chart) =>
      quadrantLayout(chart, ends).words.map((word) => word.box),
    ),
    scales: {
      x: { ...parts.scale("x"), axis: false },
      y: { ...parts.scale("y"), axis: false },
    },
    ...parts.interaction,
  })
}
