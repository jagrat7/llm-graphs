import { createChartRuntime, renderChartSvg } from "@tanstack/charts"
import type { ChartScene, SceneNode } from "@tanstack/charts"
import { describe, expect } from "vitest"
import { fc, it } from "@fast-check/vitest"

import type { PlotData, PlotPoint } from "#/ui/lib/comparison-plot-data"
import type { Model } from "#/ui/lib/model-view"

import { ProvidersService } from "#/server/services/providers"
import {
  barDefinition,
  barsMinWidth,
  captionLines,
  effortLetter,
  layoutBars,
} from "#/ui/lib/bar-definition"
import { CHART_COLOR, makeModel as baseModel, modelsArb } from "#/ui/lib/chart-test-arbitraries"
import { buildPlotData } from "#/ui/lib/comparison-plot-data"
import { metricRecord } from "#/ui/lib/metrics"
import { effortLabel } from "#/ui/lib/model-view"
import { barGroups } from "#/ui/lib/stacking"

const info = ProvidersService.info()
const SIZE = { width: 1200, height: 640 }

function makeModel({
  score = 50,
  costPerMTokens = 4,
  ...overrides
}: Partial<Model> & { model: string }): Model {
  return baseModel({
    score,
    costPerMTokens,
    sources: {
      ...metricRecord<Model["sources"]["score"]>(() => null),
      score: "deepswe",
      costPerMTokens: "artificialAnalysis",
    },
    ...overrides,
  })
}

const models = [
  makeModel({ model: "astra", effort: "low", effortOrder: 1, score: 25, costPerMTokens: 20 }),
  makeModel({ model: "astra", effort: "high", effortOrder: 3, score: 41, costPerMTokens: 20 }),
  makeModel({ model: "sonnet", effort: "low", effortOrder: 1, score: 18 }),
  makeModel({ model: "sonnet", effort: "medium", effortOrder: 2, score: 29 }),
  makeModel({ model: "sonnet", effort: "high", effortOrder: 3, score: 45 }),
  makeModel({ model: "sonnet", effort: "high", score: 19, configuration: "between tools" }),
]

/** Models priced per model, as token price is, with scores that vary by effort. */
const priced = modelsArb(["price", "score"], { perModel: ["price"], minLength: 1, maxLength: 12 })
const flatAxis = fc.constantFrom("x" as const, "y" as const)
const SCENE_RUNS = { numRuns: 25 }

type Size = { width: number; height: number }

function plotData(list: Array<Model>, flat: "x" | "y" = "x") {
  return buildPlotData(list, flat === "x" ? { x: "price", y: "score" } : { x: "score", y: "price" })
}

/** Lays the width-dependent definition out through the same runtime the adapter uses. */
function barScene(
  list: Array<Model>,
  {
    flat = "x",
    highlight = null,
    size = SIZE,
  }: { flat?: "x" | "y"; highlight?: string | null; size?: Size } = {},
) {
  const definition = barDefinition(plotData(list, flat), {
    flat,
    highlight,
    info,
    logoClass: new Map(),
    sources:
      flat === "x"
        ? { x: "artificialAnalysis", y: "deepswe" }
        : { x: "deepswe", y: "artificialAnalysis" },
  })

  return createChartRuntime<PlotPoint>().render(definition, size)
}

function flatten(nodes: ReadonlyArray<SceneNode>): Array<SceneNode> {
  return nodes.flatMap((node) => (node.kind === "group" ? flatten(node.children) : [node]))
}

function find(chartScene: ChartScene, key: string) {
  return flatten(chartScene.nodes).find((node) => node.key === key)
}

function bar(chartScene: ChartScene, id: string) {
  const node = find(chartScene, `effort-bars-0:${id}`)

  if (node?.kind !== "rect") throw new Error(`no bar ${id}`)

  return node
}

function labels(chartScene: ChartScene, suffix: string) {
  return flatten(chartScene.nodes).filter(
    (node) => node.kind === "label" && node.key.endsWith(suffix),
  )
}

/** The width the groups' cells need on their own, without the y axis's room. */
function cellsMinWidth(data: PlotData) {
  return barsMinWidth(data) - barsMinWidth({ ...data, series: [] })
}

describe("bar definition", () => {
  it.prop([priced, flatAxis], SCENE_RUNS)(
    "draws one bar per effort, lowest effort first, as tall as its value and standing on zero",
    (list, flat) => {
      const data = plotData(list, flat)
      const spread = flat === "x" ? "y" : "x"
      const chartScene = barScene(list, { flat })
      const baseline = find(chartScene, "effort-bars-0:baseline")
      const bars = data.points.map((point) => ({ point, node: bar(chartScene, point.id) }))

      expect(chartScene.points).toHaveLength(data.points.length)
      expect(baseline).toMatchObject({ kind: "rule" })
      if (baseline?.kind !== "rule") return
      for (const { node } of bars) expect(node.y + node.height).toBeCloseTo(baseline.y1)
      for (const series of data.series) {
        const xs = series.points.map((point) => bar(chartScene, point.id).x)

        expect(xs).toEqual(xs.toSorted((left, right) => left - right))
      }
      for (const left of bars) {
        for (const right of bars) {
          if (left.point.values[spread] < right.point.values[spread])
            expect(left.node.height).toBeLessThanOrEqual(right.node.height)
        }
      }
    },
  )

  it.prop([priced, flatAxis], SCENE_RUNS)("orders groups along the shared metric", (list, flat) => {
    const data = plotData(list, flat)
    const chartScene = barScene(list, { flat })
    const lefts = barGroups(data, flat).map(({ series }) =>
      Math.min(...series.points.map((point) => bar(chartScene, point.id).x)),
    )

    expect(lefts).toEqual(lefts.toSorted((left, right) => left - right))
  })

  it.prop(
    [priced.chain((list) => fc.tuple(fc.constant(list), fc.constantFrom(...list)))],
    SCENE_RUNS,
  )("dims every other group while one model is highlighted", ([list, picked]) => {
    const chartScene = barScene(list, { highlight: picked.model })

    for (const point of plotData(list).points) {
      const opacity = bar(chartScene, point.id).style?.opacity

      if (point.model.model === picked.model) expect(opacity).toBe(1)
      else expect(opacity).toBeLessThan(1)
    }
  })

  it("lays groups out the same way when the shared metric is on the vertical axis", () => {
    expect(renderChartSvg(barScene(models, { flat: "y" }), { ariaLabel: "Bars" })).toContain(
      "Score (%)",
    )
  })

  it("fades lower efforts toward the sheet and keeps the top effort's own colour", () => {
    const chartScene = barScene(models)

    expect(bar(chartScene, "sonnet-on-high").style?.fill).toBe(CHART_COLOR)
    expect(bar(chartScene, "sonnet-on-low").style?.fill).toContain("var(--effort-fade)")
    // A single-effort model has nothing to fade from.
    expect(bar(chartScene, "sonnet-on-high-between tools").style?.fill).toBe(CHART_COLOR)
  })

  it("letters each effort under its bar and captions each group by model and fixed value", () => {
    const svg = renderChartSvg(barScene(models), { ariaLabel: "Bars" })

    for (const letter of ["L", "M", "H"]) expect(svg).toContain(`>${letter}<`)
    expect(svg).toContain(">sonnet (between tools)<")
    expect(svg).toContain(">astra<")
    expect(svg).toContain(">$20<")
    expect(svg).toContain("Score (%)")
    // The groups are models, so the axis title says so rather than reading as a price scale.
    expect(svg).toContain("Models, sorted by token price ($/M)")
  })

  it("puts each bar's value over it", () => {
    const svg = renderChartSvg(barScene(models), { ariaLabel: "Bars" })

    for (const value of ["18%", "29%", "45%", "41%"]) expect(svg).toContain(`>${value}<`)
  })

  it("leaves a configuration out of a group whose name no other group shares", () => {
    const harness = "Cursor agent · CursorBench 4.0"
    const svg = renderChartSvg(
      barScene([
        makeModel({ model: "astra", effort: "low", configuration: harness }),
        makeModel({ model: "sonnet", effort: "low", configuration: harness }),
      ]),
      { ariaLabel: "Bars" },
    )

    expect(svg).toContain(">astra<")
    expect(svg).not.toMatch(/>[^<]*Cursor agent[^<]*</)
  })

  it("captions a model whose efforts differ on the shared metric with its whole span", () => {
    const svg = renderChartSvg(
      barScene([
        ...models,
        makeModel({ model: "mixed", effort: "low", effortOrder: 1, score: 30, costPerMTokens: 2 }),
        makeModel({
          model: "mixed",
          effort: "high",
          effortOrder: 3,
          score: 40,
          costPerMTokens: 20,
        }),
      ]),
      { ariaLabel: "Bars" },
    )

    expect(svg).toMatch(/>\$2(\.00)?–\$20</)
  })

  it("drops a value label that would collide with its neighbour's, never overlapping two", () => {
    const even = Array.from({ length: 6 }, (_, index) =>
      makeModel({
        model: "even",
        effort: ["minimal", "low", "medium", "high", "xhigh", "max"][index],
        effortOrder: index,
        score: 44.4,
      }),
    )
    const chartScene = barScene(even, { size: { width: 240, height: 400 } })
    const values = labels(chartScene, ":value")

    expect(values.length).toBeGreaterThan(0)
    expect(values.length).toBeLessThan(even.length)
  })

  it("ticks a duration on whole minutes when it is the metric that varies", () => {
    const timed = models.map((model, index) => ({
      ...model,
      durationSeconds: [520, 1960, 310, 640, 1180, 900][index],
      sources: { ...model.sources, durationSeconds: "deepswe" as const },
    }))
    const data = buildPlotData(timed, { x: "duration", y: "price" })
    const svg = renderChartSvg(
      createChartRuntime<PlotPoint>().render(
        barDefinition(data, {
          flat: "y",
          highlight: null,
          info,
          logoClass: new Map(),
          sources: { x: "deepswe", y: "artificialAnalysis" },
        }),
        SIZE,
      ),
      { ariaLabel: "Bars" },
    )

    expect(svg).toContain(">Task duration<")
    expect(svg).toMatch(/>\d+m</)
    expect(svg).not.toMatch(/tick-label[^>]*>\d+m \d+s</)
  })
})

describe("bar layout", () => {
  const layoutCase = fc.record({
    data: priced.map((list) => plotData(list)),
    left: fc.integer({ min: 0, max: 200 }),
    // Often narrower than the groups' minimum cells, as on a phone before the chart scrolls.
    width: fc.oneof(fc.integer({ min: 0, max: 600 }), fc.integer({ min: 0, max: 4000 })),
  })

  it.prop([layoutCase])(
    "sets the groups side by side, each bar inside its cell, filling a plot with room",
    ({ data, left, width }) => {
      const { slot, cells } = layoutBars(barGroups(data, "x"), left, width)

      expect(cells[0].left).toBe(left)
      if (width >= cellsMinWidth(data)) expect(cells.at(-1)!.right).toBeCloseTo(left + width)
      expect(cells.at(-1)!.right - left).toBeLessThanOrEqual(
        Math.max(width, cellsMinWidth(data)) + 1e-6,
      )
      for (const [index, cell] of cells.entries()) {
        if (index > 0) expect(cell.left).toBe(cells[index - 1].right)
        expect(cell.center).toBeCloseTo((cell.left + cell.right) / 2)
        for (const [position, { center, width: barWidth }] of cell.bars.entries()) {
          expect(center - barWidth / 2).toBeGreaterThanOrEqual(cell.left)
          expect(center + barWidth / 2).toBeLessThanOrEqual(cell.right)
          if (position > 0) expect(center - cell.bars[position - 1].center).toBeCloseTo(slot)
        }
      }
    },
  )

  it.prop([layoutCase])(
    "gives a group with more efforts a cell no narrower",
    ({ data, left, width }) => {
      const { cells } = layoutBars(barGroups(data, "x"), left, width)

      for (const wide of cells)
        for (const narrow of cells)
          if (wide.bars.length > narrow.bars.length)
            expect(wide.right - wide.left).toBeGreaterThanOrEqual(narrow.right - narrow.left - 1e-9)
    },
  )

  it.prop([layoutCase, fc.integer({ min: 0, max: 4000 })])(
    "widens bars with the plot up to a cap, then spreads the groups out instead",
    ({ data, left, width }, extra) => {
      const groups = barGroups(data, "x")
      const narrow = layoutBars(groups, left, width)
      const wide = layoutBars(groups, left, width + extra)
      const widest = layoutBars(groups, left, 1e6)

      expect(wide.slot).toBeGreaterThanOrEqual(narrow.slot)
      expect(wide.slot).toBeLessThanOrEqual(widest.slot)
      expect(layoutBars(groups, left, 2e6).slot).toBe(widest.slot)
    },
  )

  it("keeps a caption's cell readable however many bars its neighbours have", () => {
    const crowd = [
      ...Array.from({ length: 6 }, (_, index) =>
        makeModel({ model: "wide", effort: `l${index}`, effortOrder: index, score: 20 + index }),
      ),
      makeModel({ model: "lone", score: 30, costPerMTokens: 8 }),
    ]
    const layout = layoutBars(barGroups(plotData(crowd), "x"), 0, 200).cells
    const lone = layout.find((group) => group.group.series.key === "lone")!

    expect(lone.right - lone.left).toBeGreaterThanOrEqual(64)
  })

  it.prop([priced, priced])("asks for more width as groups and efforts are added", (list, more) => {
    const extra = more.map((model) => ({ ...model, model: `${model.model}-more` }))

    expect(barsMinWidth(plotData([...list, ...extra]))).toBeGreaterThan(
      barsMinWidth(plotData(list)),
    )
  })
})

describe("bar captions", () => {
  const name = fc
    .array(fc.stringMatching(/^[A-Za-z0-9.-]{1,14}$/), { minLength: 1, maxLength: 5 })
    .map((words) => words.join(" "))

  it.prop([name, fc.integer({ min: 20, max: 400 })])(
    "keeps every word on at most two lines, cutting a line short only when it must",
    (text, width) => {
      const lines = captionLines(text, width)
      const cut = lines.some((line) => line.endsWith("…"))

      expect(lines.length).toBeGreaterThanOrEqual(1)
      expect(lines.length).toBeLessThanOrEqual(2)
      if (!cut) expect(lines.join(" ")).toBe(text)
      if (lines.length === 1 && !cut) expect(lines).toEqual([text])
      // Every cut line is no longer than the widest line that fits.
      const fits = Math.max(...captionLines("x".repeat(400), width).map((line) => line.length))

      for (const line of lines)
        if (line.endsWith("…")) expect(line.length).toBeLessThanOrEqual(fits)
    },
  )

  it.prop([name])("keeps a name that fits on one line", (text) => {
    expect(captionLines(text, 10_000)).toEqual([text])
  })

  it("splits a long name between words where the longer line is shortest", () => {
    expect(captionLines("Gemini 3.8 Flash", 70)).toEqual(["Gemini", "3.8 Flash"])
  })
})

describe("effort letters", () => {
  const level = fc.oneof(
    fc.constantFrom("default", "unknown", "minimal", "low", "medium", "high", "xhigh", "max"),
    fc.integer({ min: 1, max: 64 }).map((budget) => `${budget}k`),
  )

  it.prop([fc.constantFrom("on" as const, "off" as const, "unknown" as const), level])(
    "letters every effort a model can carry, and none for a model without one",
    (mode, value) => {
      const letter = effortLetter(effortLabel(mode, value))

      if (value === "default") expect(letter).toBeNull()
      else if (mode === "off") expect(letter).toBe("Off")
      else if (value === "unknown") expect(letter).toBe("?")
      else expect(letter).toMatch(/^([A-Z][a-z]?|\d+K)$/)
    },
  )

  it("abbreviates the usual levels and keeps budgets as they are", () => {
    expect(["minimal", "low", "medium", "high", "xhigh", "max"].map(effortLetter)).toEqual([
      "Mn",
      "L",
      "M",
      "H",
      "X",
      "Mx",
    ])
    expect(effortLetter("16K")).toBe("16K")
  })
})
