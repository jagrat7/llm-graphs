import { createChartScene, renderChartSvg } from "@tanstack/charts"
import type { SceneNode } from "@tanstack/charts"
import { describe, expect } from "vitest"
import { fc, it } from "@fast-check/vitest"

import type { Metric } from "#/ui/lib/metrics"

import { ProvidersService } from "#/server/services/providers"
import { makeModel, modelsArb } from "#/ui/lib/chart-test-arbitraries"
import { buildPlotData } from "#/ui/lib/comparison-plot-data"
import { METRIC_CONFIG } from "#/ui/lib/metrics"
import { bestEffortData, quadrantDefinition } from "#/ui/lib/quadrant-definition"

const info = ProvidersService.info()
const options = {
  highlight: null,
  info,
  logoClass: new Map<string, string>(),
  sources: { x: "deepswe", y: "deepswe" } as const,
}

/** Score, a cost that is better low, and two metrics with no better end. */
const METRICS = ["score", "cost", "price", "votes"] as const satisfies ReadonlyArray<Metric>
const metric = fc.constantFrom(...METRICS)
const quadrantCase = fc
  .tuple(metric, metric, modelsArb(METRICS, { minLength: 1 }))
  .map(([x, y, models]) => buildPlotData(models, { x, y }))
const size = fc.record({
  width: fc.integer({ min: 320, max: 1600 }),
  height: fc.integer({ min: 240, max: 900 }),
})

function flatten(nodes: ReadonlyArray<SceneNode>): Array<SceneNode> {
  return nodes.flatMap((node) => (node.kind === "group" ? flatten(node.children) : [node]))
}

describe("bestEffortData", () => {
  it.prop([quadrantCase])(
    "keeps one point per model, its best effort on the first axis with a better end",
    (data) => {
      const best = bestEffortData(data)
      const judged = (["y", "x"] as const).find((axis) => METRIC_CONFIG[data.metrics[axis]!].better)

      expect(best.points.map((point) => point.seriesKey)).toEqual(
        data.series.map((series) => series.key),
      )
      for (const [index, series] of data.series.entries()) {
        const chosen = series.points.find((point) => point.id === best.points[index].id)!

        expect(chosen).toBeDefined()
        for (const point of series.points) {
          if (judged == null) {
            expect(point.model.effortOrder).toBeLessThanOrEqual(chosen.model.effortOrder)
            continue
          }
          const sign = METRIC_CONFIG[data.metrics[judged]!].better === "higher" ? 1 : -1

          expect(sign * point.values[judged]).toBeLessThanOrEqual(sign * chosen.values[judged])
        }
      }
    },
  )
})

describe("quadrantDefinition", () => {
  it.prop([quadrantCase, size], { numRuns: 40 })(
    "crosses both axes in the middle and splits each half into four equal bands",
    (data, chartSize) => {
      const scene = createChartScene(quadrantDefinition(bestEffortData(data), options), chartSize)
      const nodes = flatten(scene.nodes)
      const { chart } = scene
      const rule = (key: string) => nodes.find((node) => node.key === `quadrant-0:${key}`)
      const grid = (axis: "x" | "y") =>
        nodes.flatMap((node) =>
          node.kind === "rule" && node.key.startsWith(`quadrant-0:grid:${axis}:`)
            ? [axis === "x" ? node.x1 : node.y1]
            : [],
        )

      expect(rule("x")).toMatchObject({
        y1: chart.y + chart.height / 2,
        y2: chart.y + chart.height / 2,
      })
      expect(rule("y")).toMatchObject({
        x1: chart.x + chart.width / 2,
        x2: chart.x + chart.width / 2,
      })
      expect(grid("x")).toEqual(
        [1, 2, 3, 5, 6, 7].map((band) => chart.x + (band * chart.width) / 8),
      )
      expect(grid("y")).toEqual(
        [1, 2, 3, 5, 6, 7].map((band) => chart.y + (band * chart.height) / 8),
      )
    },
  )

  it.prop([quadrantCase], { numRuns: 40 })(
    "names each tip in the metric's words and draws one marker per model",
    (data) => {
      const best = bestEffortData(data)
      const scene = createChartScene(quadrantDefinition(best, options), {
        width: 1200,
        height: 640,
      })
      const words = flatten(scene.nodes).flatMap((node) =>
        node.kind === "label" && node.key.startsWith("quadrant-0:") ? [node.text] : [],
      )
      const ends = (axis: "x" | "y") => METRIC_CONFIG[data.metrics[axis]!].ends

      expect(words).toEqual([ends("y").high, ends("y").low, ends("x").low, ends("x").high])
      expect(scene.points).toHaveLength(data.series.length)
    },
  )

  it("shows no axis titles, tick values, effort tiers or run lines", () => {
    const data = buildPlotData(
      [
        makeModel({ model: "alpha", effort: "low", effortOrder: 1, score: 40, costPerTask: 2 }),
        makeModel({ model: "alpha", effort: "high", effortOrder: 3, score: 60, costPerTask: 6 }),
        makeModel({ model: "beta", score: 52, costPerTask: 12 }),
      ],
      { x: "cost", y: "score" },
    )
    const scene = createChartScene(quadrantDefinition(bestEffortData(data), options), {
      width: 1200,
      height: 640,
    })
    const nodes = flatten(scene.nodes)
    const svg = renderChartSvg(scene, { ariaLabel: "Comparison" })
    const names = nodes.flatMap((node) =>
      node.kind === "label" && node.key.startsWith("model-labels-2:") ? [node.text] : [],
    )

    expect(svg).not.toContain("Task cost ($/task)")
    expect(svg).not.toContain("Score (%)")
    expect(svg).not.toMatch(/\$\d/)
    expect(names).toEqual(expect.arrayContaining(["alpha", "beta"]))
    expect(names).not.toContain("HIGH")
    expect(nodes.some((node) => node.key.startsWith("model-runs-1:line"))).toBe(false)
  })
})
