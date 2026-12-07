import { describe, expect } from "vitest"
import { fc, it } from "@fast-check/vitest"

import type { PlotPoint } from "#/ui/lib/comparison-plot-data"

import { modelsArb } from "#/ui/lib/chart-test-arbitraries"
import { buildPlotData } from "#/ui/lib/comparison-plot-data"
import { METRIC_CONFIG, METRICS, type Metric } from "#/ui/lib/metrics"
import { drawnFrontier, hasParetoFrontier, paretoFrontier } from "#/ui/lib/pareto"

const pairs = METRICS.flatMap((x) => METRICS.map((y) => ({ x, y })))
const tradeOffs = pairs.filter((metrics) => hasParetoFrontier(buildPlotData([], metrics)))

/** A pair of metrics with a frontier, and models measured on both. */
const frontierCase = fc
  .constantFrom(...tradeOffs)
  .chain((metrics) =>
    fc.tuple(fc.constant(metrics), modelsArb([metrics.x, metrics.y], { maxLength: 20 })),
  )
  .map(([metrics, models]) => ({ metrics, data: buildPlotData(models, metrics) }))

const sign = (metric: Metric) => (METRIC_CONFIG[metric].better === "higher" ? 1 : -1)

/** A point's values turned so that higher is better on both axes. */
function goodness(metrics: { x: Metric; y: Metric }, point: PlotPoint) {
  return { x: sign(metrics.x) * point.values.x, y: sign(metrics.y) * point.values.y }
}

function beats(metrics: { x: Metric; y: Metric }, left: PlotPoint, right: PlotPoint) {
  const a = goodness(metrics, left)
  const b = goodness(metrics, right)

  return a.x >= b.x && a.y >= b.y && (a.x > b.x || a.y > b.y)
}

const ids = (points: ReadonlyArray<PlotPoint>) => points.map((point) => point.id)
const has = (metrics: { x: Metric; y: Metric; z?: Metric }) =>
  hasParetoFrontier(buildPlotData([], metrics))

describe("pareto frontier", () => {
  it.prop([frontierCase])(
    "keeps only points nothing beats, each a distinct input point",
    ({ metrics, data }) => {
      const frontier = paretoFrontier(data)

      expect(new Set(ids(frontier)).size).toBe(frontier.length)
      for (const point of frontier) {
        expect(data.points).toContain(point)
        expect(data.points.filter((other) => beats(metrics, other, point))).toEqual([])
      }
    },
  )

  it.prop([frontierCase])(
    "leaves out only points some frontier point beats or repeats",
    ({ metrics, data }) => {
      const frontier = paretoFrontier(data)

      for (const point of data.points.filter((each) => !frontier.includes(each))) {
        expect(
          frontier.some(
            (kept) =>
              beats(metrics, kept, point) ||
              (kept.values.x === point.values.x && kept.values.y === point.values.y),
          ),
        ).toBe(true)
      }
    },
  )

  it.prop([frontierCase])("runs from the best on x to the best on y", ({ metrics, data }) => {
    const turned = paretoFrontier(data).map((point) => goodness(metrics, point))

    for (const [index, point] of turned.entries()) {
      if (index === 0) continue
      expect(point.x).toBeLessThan(turned[index - 1].x)
      expect(point.y).toBeGreaterThan(turned[index - 1].y)
    }
  })

  it.prop([frontierCase])("keeps the first of identical variants", ({ data }) => {
    const frontier = paretoFrontier(data)

    for (const point of frontier) {
      const first = data.points.find(
        (other) => other.values.x === point.values.x && other.values.y === point.values.y,
      )

      expect(first).toBe(point)
    }
  })

  it.prop([frontierCase])(
    "reads the same, reversed, with the axes swapped",
    ({ metrics, data }) => {
      const models = data.points.map((point) => point.model)
      const swapped = buildPlotData(models, { x: metrics.y, y: metrics.x })

      expect(ids(paretoFrontier(swapped))).toEqual(ids(paretoFrontier(data)).toReversed())
    },
  )

  it.prop([frontierCase])("is its own frontier", ({ metrics, data }) => {
    const frontier = paretoFrontier(data)
    const again = buildPlotData(
      frontier.map((point) => point.model),
      metrics,
    )

    expect(ids(paretoFrontier(again))).toEqual(ids(frontier))
  })

  it.prop([fc.constantFrom(...METRICS), fc.constantFrom(...METRICS), fc.constantFrom(...METRICS)])(
    "needs Score on one axis of a 2D plot, either way round",
    (x, y, z) => {
      expect(has({ x, y })).toBe(has({ x: y, y: x }))
      expect(has({ x, y, z })).toBe(false)
      if (x !== "score" && y !== "score") expect(has({ x, y })).toBe(false)
    },
  )

  it("only draws for Score against a metric it trades off with", () => {
    expect(tradeOffs).toEqual(
      expect.arrayContaining([
        { x: "cost", y: "score" },
        { x: "duration", y: "score" },
        { x: "score", y: "speed" },
      ]),
    )
    expect(tradeOffs).not.toContainEqual({ x: "price", y: "score" })
    expect(tradeOffs).not.toContainEqual({ x: "cost", y: "duration" })
  })

  it.prop([frontierCase])(
    "draws a frontier of two or more only when some variant falls off it",
    ({ data }) => {
      const drawn = drawnFrontier(data)
      const frontier = paretoFrontier(data)
      const worthDrawing = frontier.length > 1 && frontier.length < data.points.length

      expect(drawn).toEqual(worthDrawing ? frontier : [])
    },
  )
})
