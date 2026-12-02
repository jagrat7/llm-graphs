import { createChartScene, renderChartSvg } from "@tanstack/charts"
import type { SceneNode } from "@tanstack/charts"
import { describe, expect, it } from "vitest"

import type { Model } from "#/ui/lib/model-view"

import { ProvidersService } from "#/server/services/providers"
import { buildPlotData } from "#/ui/lib/comparison-plot-data"
import { metricRecord } from "#/ui/lib/metrics"
import { quadrantDefinition } from "#/ui/lib/quadrant-definition"
import { scatterDefinition } from "#/ui/lib/scatter-definition"

const info = ProvidersService.info()
const SIZE = { width: 1200, height: 640 }

function makeModel(model: string, score: number, costPerTask: number): Model {
  return {
    ...metricRecord<number | null>(() => null),
    model,
    displayName: model,
    vendor: model,
    releaseDate: null,
    chartColor: "oklch(0.62 0.15 339)",
    logoUrl: null,
    mode: "unknown",
    level: "unknown",
    effort: "default",
    effortOrder: 0,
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
  [makeModel("alpha", 40, 2), makeModel("beta", 60, 6), makeModel("gamma", 52, 12)],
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

/** The model runs' node keys, which carry their mark's place in the list. */
function runKeys(nodes: ReadonlyArray<SceneNode>) {
  return new Set(
    flatten(nodes)
      .map((node) => node.key)
      .filter((key) => key.startsWith("model-runs-4:")),
  )
}

describe("quadrantDefinition", () => {
  const scene = createChartScene(quadrantDefinition(data, options), SIZE)
  const nodes = flatten(scene.nodes)

  it("names each tip in the metric's words in place of axis titles and tick values", () => {
    const svg = renderChartSvg(scene, { ariaLabel: "Comparison" })
    const words = nodes.flatMap((node) =>
      node.kind === "label" && node.key.startsWith("quadrant-1:") ? [node.text] : [],
    )

    expect(words).toEqual(["Higher score", "Lower score", "Cheaper", "Pricier"])
    expect(svg).not.toContain("Task cost ($/task)")
    expect(svg).not.toContain("Score (%)")
    expect(svg).not.toMatch(/\$\d/)
  })

  it("crosses both axes in the middle of the plot", () => {
    const rules = nodes.filter((node) => node.kind === "rule" && /^quadrant-1:[xy]$/.test(node.key))
    const middle = {
      x: scene.chart.x + scene.chart.width / 2,
      y: scene.chart.y + scene.chart.height / 2,
    }

    expect(rules).toHaveLength(2)
    expect(rules).toContainEqual(expect.objectContaining({ y1: middle.y, y2: middle.y }))
    expect(rules).toContainEqual(expect.objectContaining({ x1: middle.x, x2: middle.x }))
  })

  it("keeps the scatter's marks at the same places, so the switch between them animates", () => {
    const scatter = createChartScene(scatterDefinition(data, options), SIZE)

    expect(runKeys(scene.nodes).size).toBeGreaterThan(0)
    expect(runKeys(scene.nodes)).toEqual(runKeys(scatter.nodes))
  })
})
