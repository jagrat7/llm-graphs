import { createChartScene, findNearestPoint, renderChartSvg } from "@tanstack/charts"
import type { SceneNode } from "@tanstack/charts"
import { describe, expect } from "vitest"
import { fc, it } from "@fast-check/vitest"

import type { AxisScale, PlotData } from "#/ui/lib/comparison-plot-data"
import type { Model } from "#/ui/lib/model-view"

import { ProvidersService } from "#/server/services/providers"
import { modelsArb } from "#/ui/lib/chart-test-arbitraries"
import { buildPlotData } from "#/ui/lib/comparison-plot-data"
import { metricAxisLabel } from "#/ui/lib/metrics"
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
const SCENE_RUNS = { numRuns: 25 }

/** Every openai model carries its vendor's logo; the others draw a dot. */
const LOGO = "data:image/svg+xml,openai"
const logoClass = new Map([[LOGO, "logo-openai"]])
const scored = modelsArb(["cost", "score", "price"], { minLength: 1, maxLength: 10 }).map(
  (list): Array<Model> =>
    list.map((model) => (model.vendor === "openai" ? { ...model, logoUrl: LOGO } : model)),
)

function render(
  data: PlotData,
  { highlight = null, frontier }: { highlight?: string | null; frontier?: boolean } = {},
) {
  return createChartScene(
    scatterDefinition(data, {
      highlight,
      info,
      logoClass,
      sources: { x: "terminalBench", y: "terminalBench" },
      frontier,
    }),
    SIZE,
  )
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

describe("scatter definition", () => {
  it.prop([scored], SCENE_RUNS)(
    "makes every effort variant one interactive marker, a logo where its vendor has one",
    (list) => {
      const data = buildPlotData(list, XY)
      const chartScene = render(data)
      const nodes = flatten(chartScene.nodes)
      const seriesOf = new Map(data.points.map((point) => [point.id, point.seriesKey]))

      expect(chartScene.points.map((point) => point.key).toSorted()).toEqual(
        data.points.map((point) => `model-runs-3:${point.id}`).toSorted(),
      )
      for (const point of chartScene.points)
        expect(point.group).toBe(seriesOf.get(point.key.replace(/^model-runs-3:/, "")))
      for (const point of data.points) {
        const marker = nodes.find((node) => node.key === `model-runs-3:${point.id}`)

        expect(marker).toMatchObject(
          point.logoUrl == null ? { kind: "dot" } : { kind: "rect", className: "logo-openai" },
        )
      }
    },
  )

  it.prop([scored], SCENE_RUNS)(
    "names each run at most once, by its name and the effort tier of one of its variants",
    (list) => {
      const data = buildPlotData(list, XY)
      const nodes = flatten(render(data).nodes)

      for (const series of data.series) {
        const label = (part: string) =>
          nodes.flatMap((node) =>
            node.kind === "label" && node.key === `model-labels-4:${series.key}:${part}`
              ? [node.text]
              : [],
          )
        const tiers = series.points.map((point) => point.model.effort.toUpperCase())

        expect(label("name").length).toBeLessThanOrEqual(1)
        for (const name of label("name")) expect(name).toBe(series.label)
        for (const tier of label("effort")) expect(tiers).toContain(tier)
      }
    },
  )

  it.prop([scored, fc.constantFrom<AxisScale>("linear", "log")], SCENE_RUNS)(
    "titles both axes with their metric, saying when one is on a log scale",
    (list, scale) => {
      const data = buildPlotData(list, XY, {}, { x: scale })
      const svg = renderChartSvg(render(data), { ariaLabel: "Comparison" })

      expect(svg).toContain(metricAxisLabel("cost", "terminalBench", info, data.scales.x))
      expect(svg).toContain(metricAxisLabel("score", "terminalBench", info))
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
  )(
    "draws a drawn frontier as one dashed line through its variants, under the runs, muting the rest",
    (list, metrics, shown) => {
      const data = buildPlotData(list, metrics)
      const chartScene = render(data, { frontier: shown })
      const nodes = flatten(chartScene.nodes)
      const front = shown ? drawnFrontier(data) : []
      const opacity = opacities(nodes)
      const pareto = nodes.filter((node) => node.key.startsWith("pareto-frontier-2:"))
      const at = (id: string) => {
        const point = chartScene.points.find((each) => each.key === `model-runs-3:${id}`)!

        return [point.x, point.y]
      }

      if (front.length === 0) expect(pareto).toEqual([])
      else {
        expect(pareto).toHaveLength(1)
        expect(pareto[0]).toMatchObject({
          kind: "polyline",
          points: front.map((point) => at(point.id)),
        })
        expect(pareto[0].style?.strokeDasharray).toBeTruthy()
        expect(nodes.indexOf(pareto[0])).toBeLessThan(
          nodes.findIndex((node) => node.key.startsWith("model-runs-3:")),
        )
      }
      for (const point of data.points) {
        if (front.length === 0 || front.includes(point)) expect(opacity(point.id)).toBe(1)
        else expect(opacity(point.id)).toBeLessThan(1)
      }
    },
  )

  it.prop(
    [scored.chain((list) => fc.tuple(fc.constant(list), fc.constantFrom(...list)))],
    SCENE_RUNS,
  )("dims every other model while one is highlighted, over the frontier", ([list, picked]) => {
    const data = buildPlotData(list, XY)
    const opacity = opacities(flatten(render(data, { highlight: picked.model }).nodes))

    for (const point of data.points) {
      if (point.model.model === picked.model) expect(opacity(point.id)).toBe(1)
      else expect(opacity(point.id)).toBeLessThan(1)
    }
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
})
