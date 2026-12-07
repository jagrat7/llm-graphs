import { createChartScene, findNearestPoint, renderChartSvg } from "@tanstack/charts"
import type { SceneNode } from "@tanstack/charts"
import { describe, expect } from "vitest"
import { fc, it } from "@fast-check/vitest"

import type { PlotData } from "#/ui/lib/comparison-plot-data"
import type { Model } from "#/ui/lib/model-view"

import { ProvidersService } from "#/server/services/providers"
import { makeModel as baseModel, modelsArb } from "#/ui/lib/chart-test-arbitraries"
import { buildPlotData } from "#/ui/lib/comparison-plot-data"
import { metricRecord } from "#/ui/lib/metrics"
import { drawnFrontier } from "#/ui/lib/pareto"
import {
  boxesOverlap,
  LABEL_COLLISION_GAP,
  LABEL_NAME_SIZE,
  labelBlockSize,
  placeSeriesLabels,
  type LabelBounds,
  type PlacedLabel,
} from "#/ui/lib/plot-labels"
import { scatterDefinition } from "#/ui/lib/scatter-definition"

const info = ProvidersService.info()
const SIZE = { width: 1200, height: 640 }
const XY = { x: "cost", y: "score" } as const

function makeModel(overrides: Partial<Model> & { model: string }): Model {
  return baseModel({
    sources: {
      ...metricRecord<Model["sources"]["score"]>(() => null),
      score: "deepswe",
      costPerTask: "deepswe",
    },
    ...overrides,
  })
}

const models = [
  makeModel({ model: "alpha", effort: "low", effortOrder: 1, score: 40, costPerTask: 2 }),
  makeModel({ model: "alpha", effort: "high", effortOrder: 3, score: 60, costPerTask: 6 }),
  makeModel({
    model: "beta",
    score: 52,
    costPerTask: 12,
    logoUrl: "data:image/svg+xml,beta",
  }),
]

const scored = modelsArb(["cost", "score", "price"], { minLength: 1, maxLength: 10 })
const SCENE_RUNS = { numRuns: 25 }

function render(
  data: PlotData,
  {
    highlight = null,
    frontier,
    logoClass = new Map<string, string>(),
  }: { highlight?: string | null; frontier?: boolean; logoClass?: Map<string, string> } = {},
) {
  return createChartScene(
    scatterDefinition(data, {
      highlight,
      info,
      logoClass,
      sources: { x: "deepswe", y: "deepswe" },
      frontier,
    }),
    SIZE,
  )
}

function scene(highlight: string | null = null) {
  return render(buildPlotData(models, XY), {
    highlight,
    logoClass: new Map([["data:image/svg+xml,beta", "logo-beta"]]),
  })
}

function flatten(nodes: ReadonlyArray<SceneNode>): Array<SceneNode> {
  return nodes.flatMap((node) => (node.kind === "group" ? flatten(node.children) : [node]))
}

function opacities(nodes: ReadonlyArray<SceneNode>) {
  return (id: string) => nodes.find((node) => node.key === `model-runs-3:${id}`)?.style?.opacity
}

function distance(a: { x: number; y: number }, b: { x: number; y: number }) {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function svgOf(data: PlotData) {
  return renderChartSvg(render(data), { ariaLabel: "Comparison" })
}

describe("scatter definition", () => {
  it.prop([scored], SCENE_RUNS)(
    "makes every effort variant one interactive point, grouped by its run",
    (list) => {
      const data = buildPlotData(list, XY)
      const chartScene = render(data)
      const seriesOf = new Map(data.points.map((point) => [point.id, point.seriesKey]))

      expect(chartScene.points.map((point) => point.key).toSorted()).toEqual(
        data.points.map((point) => `model-runs-3:${point.id}`).toSorted(),
      )
      for (const point of chartScene.points)
        expect(point.group).toBe(seriesOf.get(point.key.replace(/^model-runs-3:/, "")))
    },
  )

  it.prop([scored], SCENE_RUNS)("finds the point under the pointer", (list) => {
    const chartScene = render(buildPlotData(list, XY))

    for (const point of chartScene.points) {
      const found = findNearestPoint(chartScene, point.x, point.y, 0)
      const crowded = chartScene.points.some(
        (other) => other !== point && distance(other, point) < 20,
      )

      expect(found).toBeDefined()
      if (!crowded) expect(found?.key).toBe(point.key)
      else expect(distance(found!, point)).toBeLessThan(20)
    }
  })

  it.prop(
    [scored, fc.constantFrom(XY, { x: "price", y: "score" } as const), fc.boolean()],
    SCENE_RUNS,
  )("mutes exactly the variants off a drawn frontier", (list, metrics, shown) => {
    const data = buildPlotData(list, metrics)
    const nodes = flatten(render(data, { frontier: shown }).nodes)
    const front = shown ? drawnFrontier(data) : []
    const opacity = opacities(nodes)

    expect(nodes.some((node) => node.key.startsWith("pareto-frontier-2:"))).toBe(front.length > 0)
    for (const point of data.points) {
      if (front.length === 0 || front.includes(point)) expect(opacity(point.id)).toBe(1)
      else expect(opacity(point.id)).toBeLessThan(1)
    }
  })

  it.prop(
    [scored.chain((list) => fc.tuple(fc.constant(list), fc.constantFrom(...list)))],
    SCENE_RUNS,
  )("dims every other model while one is highlighted, over the frontier", ([list, picked]) => {
    const data = buildPlotData(list, XY)
    const highlight = data.points.find((point) => point.model === picked)!.seriesKey
    const opacity = opacities(flatten(render(data, { highlight }).nodes))

    for (const point of data.points) {
      if (point.seriesKey === highlight) expect(opacity(point.id)).toBe(1)
      else expect(opacity(point.id)).toBeLessThan(1)
    }
  })

  it("paints a logo as a masked rect and a logo-less model as a dot", () => {
    const nodes = flatten(scene().nodes)
    const beta = nodes.find((node) => node.key === "model-runs-3:beta-unknown-unknown")
    const alpha = nodes.find((node) => node.key === "model-runs-3:alpha-on-high")

    expect(beta).toMatchObject({ kind: "rect", className: "logo-beta", width: 16, height: 16 })
    expect(alpha).toMatchObject({ kind: "dot" })
    expect(nodes.some((node) => node.kind === "polyline")).toBe(true)
  })

  it("names each model once, with its effort tier", () => {
    const text = flatten(scene().nodes).flatMap((node) =>
      node.kind === "label" ? [node.text] : [],
    )

    expect(text.filter((label) => label === "alpha")).toHaveLength(1)
    expect(text).toContain("HIGH")
    expect(text).toContain("beta")
  })

  it("serializes to SVG with axis titles and formatted ticks", () => {
    const svg = renderChartSvg(scene(), { ariaLabel: "Comparison" })

    expect(svg).toContain("Task cost ($/task)")
    expect(svg).toContain("Score (%)")
    expect(svg).not.toContain("Task cost · $/task")
    expect(svg).toMatch(/\$\d/)
    expect(svg).toContain('class="logo-beta"')
  })

  it("ticks a duration axis on whole minutes", () => {
    const timed = models.map((model, index) => ({
      ...model,
      durationSeconds: [310, 1180, 2560][index],
      sources: { ...model.sources, durationSeconds: "deepswe" as const },
    }))
    const svg = svgOf(buildPlotData(timed, { x: "duration", y: "score" }))

    expect(svg).toContain(">Task duration<")
    expect(svg).toMatch(/>\d+m</)
    expect(svg).not.toMatch(/>\d+m \d+s</)
  })

  it("draws the Pareto frontier as a dashed line under the runs", () => {
    const chartScene = scene()
    const nodes = flatten(chartScene.nodes)
    const pareto = nodes.filter((node) => node.key.startsWith("pareto-frontier-2:"))
    const firstRun = nodes.findIndex((node) => node.key.startsWith("model-runs-3:"))
    const at = (id: string) => {
      const point = chartScene.points.find((each) => each.key === `model-runs-3:${id}`)!

      return [point.x, point.y]
    }

    expect(pareto.map((node) => node.key)).toEqual(["pareto-frontier-2:line"])
    // Straight segments through alpha's two efforts, the variants nothing beats.
    expect(pareto[0]).toMatchObject({
      kind: "polyline",
      points: [at("alpha-on-low"), at("alpha-on-high")],
    })
    expect(pareto[0].kind === "polyline" && pareto[0].path).toBeUndefined()
    expect(pareto[0].style?.strokeDasharray).toBeTruthy()
    expect(nodes.indexOf(pareto[0])).toBeLessThan(firstRun)
  })

  it("draws a log cost axis with decade ticks", () => {
    const priced = [0.05, 0.1, 0.2, 0.4, 60].map((costPerTask, index) =>
      makeModel({ model: `m${index}`, costPerTask, score: 20 + index * 10 }),
    )
    const svg = svgOf(buildPlotData(priced, XY, {}, { x: "log" }))

    expect(svg).toContain("Task cost ($/task, log scale)")
    for (const tick of ["$0.1", "$1", "$10"]) expect(svg).toContain(`>${tick}<`)
  })
})

function labelBox(label: PlacedLabel): LabelBounds {
  const { width, height } = labelBlockSize(label)
  const left =
    label.anchor === "start"
      ? label.x
      : label.anchor === "end"
        ? label.x - width
        : label.x - width / 2
  const top = label.nameY - LABEL_NAME_SIZE

  return { left, right: left + width, top, bottom: top + height }
}

describe("label placement", () => {
  const BOUNDS = { left: 0, top: 0, right: 400, bottom: 300 }
  const MARKER_HALF = 5
  const position = fc.record({
    x: fc.integer({ min: BOUNDS.left, max: BOUNDS.right }),
    y: fc.integer({ min: BOUNDS.top, max: BOUNDS.bottom }),
  })
  const placement = scored.chain((list) => {
    const data = buildPlotData(list, XY)

    return fc
      .array(position, { minLength: data.points.length, maxLength: data.points.length })
      .map((spots) => ({
        data,
        positions: new Map(data.points.map((point, index) => [point.id, spots[index]])),
      }))
  })

  it.prop([placement])(
    "names a model at most once, inside the plot, clear of other names and every marker",
    ({ data, positions }) => {
      const placed = placeSeriesLabels(data, positions, BOUNDS, () => MARKER_HALF)
      const boxes = placed.map(labelBox)
      const markers = [...positions.values()].map(({ x, y }) => ({
        left: x - MARKER_HALF,
        right: x + MARKER_HALF,
        top: y - MARKER_HALF,
        bottom: y + MARKER_HALF,
      }))

      expect(new Set(placed.map((label) => label.key)).size).toBe(placed.length)
      for (const label of placed)
        expect(data.series.map((series) => series.key)).toContain(label.key)
      for (const [index, box] of boxes.entries()) {
        expect(box.left).toBeGreaterThanOrEqual(BOUNDS.left - 1e-9)
        expect(box.right).toBeLessThanOrEqual(BOUNDS.right + 1e-9)
        expect(box.top).toBeGreaterThanOrEqual(BOUNDS.top - 1e-9)
        expect(box.bottom).toBeLessThanOrEqual(BOUNDS.bottom + 1e-9)
        for (const marker of markers) expect(boxesOverlap(box, marker)).toBe(false)
        for (const other of boxes.slice(index + 1))
          expect(boxesOverlap(box, other, LABEL_COLLISION_GAP - 1e-9)).toBe(false)
      }
    },
  )

  it("drops a name that cannot fit without leaving the plot", () => {
    const data = buildPlotData(models, XY)
    const placed = placeSeriesLabels(
      data,
      new Map([
        ["alpha-on-low", { x: 10, y: 10 }],
        ["alpha-on-high", { x: 10, y: 10 }],
        ["beta-unknown-unknown", { x: 30, y: 10 }],
      ]),
      { left: 0, top: 0, right: 40, bottom: 20 },
      () => MARKER_HALF,
    )

    expect(placed).toEqual([])
  })
})
