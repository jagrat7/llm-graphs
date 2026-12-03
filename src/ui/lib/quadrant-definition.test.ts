import { createChartScene, renderChartSvg } from "@tanstack/charts"
import type { SceneNode } from "@tanstack/charts"
import { describe, expect, it } from "vitest"

import type { Model } from "#/ui/lib/model-view"

import { ProvidersService } from "#/server/services/providers"
import { buildPlotData } from "#/ui/lib/comparison-plot-data"
import { metricRecord } from "#/ui/lib/metrics"
import { bestEffortData, quadrantDefinition } from "#/ui/lib/quadrant-definition"

const info = ProvidersService.info()
const SIZE = { width: 1200, height: 640 }

function makeModel(
  model: string,
  effort: string,
  effortOrder: number,
  score: number,
  costPerTask: number,
): Model {
  return {
    ...metricRecord<number | null>(() => null),
    model,
    displayName: model,
    vendor: model,
    releaseDate: null,
    chartColor: "oklch(0.62 0.15 339)",
    logoUrl: null,
    mode: effort === "default" ? "unknown" : "on",
    level: effort === "default" ? "unknown" : effort,
    effort,
    effortOrder,
    score,
    costPerTask,
    sources: {
      ...metricRecord<Model["sources"]["score"]>(() => null),
      score: "deepswe",
      costPerTask: "deepswe",
    },
  }
}

const data = buildPlotData(
  [
    makeModel("alpha", "low", 1, 40, 2),
    makeModel("alpha", "high", 3, 60, 6),
    makeModel("alpha", "max", 4, 55, 9),
    makeModel("beta", "default", 0, 52, 12),
    makeModel("gamma", "default", 0, 30, 1),
  ],
  { x: "cost", y: "score" },
)
const options = {
  highlight: null,
  info,
  logoClass: new Map<string, string>(),
  sources: { x: "deepswe", y: "deepswe" } as const,
}

function flatten(nodes: ReadonlyArray<SceneNode>): Array<SceneNode> {
  return nodes.flatMap((node) => (node.kind === "group" ? flatten(node.children) : [node]))
}

describe("bestEffortData", () => {
  it("keeps one point per model, the effort with the best score", () => {
    const best = bestEffortData(data)

    expect(best.points.map((point) => point.id)).toEqual([
      "alpha-on-high",
      "beta-unknown-unknown",
      "gamma-unknown-unknown",
    ])
  })
})

describe("quadrantDefinition", () => {
  const best = bestEffortData(data)
  const scene = createChartScene(quadrantDefinition(best, options), SIZE)
  const nodes = flatten(scene.nodes)
  const labels = (prefix: string) =>
    nodes.flatMap((node) => (node.kind === "label" && node.key.startsWith(prefix) ? [node] : []))

  it("names each tip in the metric's words in place of axis titles and tick values", () => {
    const svg = renderChartSvg(scene, { ariaLabel: "Comparison" })

    expect(labels("quadrant-0:").map((label) => label.text)).toEqual([
      "Higher score",
      "Lower score",
      "Cheaper",
      "Pricier",
    ])
    expect(svg).not.toContain("Task cost ($/task)")
    expect(svg).not.toContain("Score (%)")
    expect(svg).not.toMatch(/\$\d/)
  })

  it("crosses both axes in the middle of the plot", () => {
    const rules = nodes.filter((node) => node.kind === "rule" && /^quadrant-0:[xy]$/.test(node.key))
    const middle = {
      x: scene.chart.x + scene.chart.width / 2,
      y: scene.chart.y + scene.chart.height / 2,
    }

    expect(rules).toHaveLength(2)
    expect(rules).toContainEqual(expect.objectContaining({ y1: middle.y, y2: middle.y }))
    expect(rules).toContainEqual(expect.objectContaining({ x1: middle.x, x2: middle.x }))
  })

  it("splits each half of both axes into equal bands, ruled from the cross", () => {
    const grid = (axis: "x" | "y") =>
      nodes.flatMap((node) =>
        node.kind === "rule" && node.key.startsWith(`quadrant-0:grid:${axis}:`)
          ? [axis === "x" ? node.x1 : node.y1]
          : [],
      )
    const step = { x: scene.chart.width / 8, y: scene.chart.height / 8 }

    expect(grid("x")).toEqual([1, 2, 3, 5, 6, 7].map((band) => scene.chart.x + band * step.x))
    expect(grid("y")).toEqual([1, 2, 3, 5, 6, 7].map((band) => scene.chart.y + band * step.y))
  })

  it("draws one marker per model with its name alone, no effort tier or run line", () => {
    expect(scene.points).toHaveLength(3)
    const names = labels("model-labels-2:").map((label) => label.text)

    expect(names).toEqual(expect.arrayContaining(["alpha", "beta", "gamma"]))
    expect(names).not.toContain("HIGH")
    expect(nodes.some((node) => node.key.startsWith("model-runs-1:line"))).toBe(false)
  })
})
