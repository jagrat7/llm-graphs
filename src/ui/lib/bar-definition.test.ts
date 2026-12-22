import { createChartRuntime, renderChartSvg } from "@tanstack/charts"
import type { ChartScene, SceneLabel, SceneNode } from "@tanstack/charts"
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
  phoneBarsMinWidth,
} from "#/ui/lib/bar-definition"
import { modelsArb } from "#/ui/lib/chart-test-arbitraries"
import { buildPlotData } from "#/ui/lib/comparison-plot-data"
import { formatMetric, metricAxisLabel } from "#/ui/lib/metrics"
import { effortLabel } from "#/ui/lib/model-view"
import { boxesOverlap, LABEL_WIDTH_RATIO, NARROW_LABEL_TYPE } from "#/ui/lib/plot-labels"
import { barGroups } from "#/ui/lib/stacking"

const info = ProvidersService.info()
const SIZE = { width: 1200, height: 640 }

/**
 * Models priced per model, as token price is, with scores that vary by effort, and now and
 * then a second harness of the same model.
 */
const priced = modelsArb(["price", "score"], {
  perModel: ["price"],
  minLength: 1,
  maxLength: 12,
  configurations: ["agent A"],
})
const flatAxis = fc.constantFrom("x" as const, "y" as const)
const SCENE_RUNS = { numRuns: 25 }

function plotData(list: Array<Model>, flat: "x" | "y" = "x") {
  return buildPlotData(list, flat === "x" ? { x: "price", y: "score" } : { x: "score", y: "price" })
}

/** Lays the width-dependent definition out through the same runtime the adapter uses. */
function barScene(
  list: Array<Model>,
  {
    flat = "x",
    highlight = null,
    phoneWidth,
  }: { flat?: "x" | "y"; highlight?: string | null; phoneWidth?: number } = {},
) {
  const definition = barDefinition(plotData(list, flat), {
    flat,
    highlight,
    info,
    logoClass: new Map(),
    sources:
      flat === "x"
        ? { x: "artificialAnalysis", y: "terminalBench" }
        : { x: "terminalBench", y: "artificialAnalysis" },
    ...(phoneWidth == null ? {} : { phone: true, minWidth: phoneWidth }),
  })

  return createChartRuntime<PlotPoint>().render(definition, {
    ...SIZE,
    width: phoneWidth ?? SIZE.width,
  })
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

function label(chartScene: ChartScene, key: string) {
  const node = find(chartScene, `effort-bars-0:${key}`)

  return node?.kind === "label" ? node : undefined
}

/** The width the groups' cells need on their own, without the y axis's room. */
function cellsMinWidth(data: PlotData) {
  return barsMinWidth(data) - barsMinWidth({ ...data, series: [] })
}

function valueBox(node: SceneLabel) {
  const size = node.fontSize ?? 0
  const half = (node.text.length * size * LABEL_WIDTH_RATIO) / 2

  return { left: node.x - half, right: node.x + half, top: node.y - size, bottom: node.y }
}

function longest(parts: ReadonlyArray<string>) {
  return Math.max(...parts.map((part) => part.length))
}

const formatPrice = (value: number) => formatMetric(value, "price", "artificialAnalysis", info)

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

  it.prop([priced, flatAxis], SCENE_RUNS)(
    "colours a model's top effort its own colour and fades the lower ones toward the sheet",
    (list, flat) => {
      const data = plotData(list, flat)
      const chartScene = barScene(list, { flat })

      for (const series of data.series) {
        for (const [index, point] of series.points.entries()) {
          const fill = bar(chartScene, point.id).style?.fill

          if (index === series.points.length - 1) expect(fill).toBe(point.color)
          else expect(fill).toContain("var(--effort-fade)")
        }
      }
    },
  )

  it.prop([priced, flatAxis], SCENE_RUNS)(
    "writes each bar's value to three figures, without overlaps, and its effort letter under it",
    (list, flat) => {
      const data = plotData(list, flat)
      const spread = flat === "x" ? "y" : "x"
      const chartScene = barScene(list, { flat })
      const boxes = data.points
        .flatMap((point) => label(chartScene, `${point.id}:value`) ?? [])
        .map(valueBox)

      for (const point of data.points) {
        const value = label(chartScene, `${point.id}:value`)
        const letter = label(chartScene, `${point.id}:effort`)
        const rounded = Number(point.values[spread].toPrecision(3))

        if (value) expect(value.text).toBe(formatMetric(rounded, "score", "terminalBench", info))
        if (letter) expect(letter.text).toBe(effortLetter(point.model.effort))
        if (effortLetter(point.model.effort) == null) expect(letter).toBeUndefined()
      }
      for (const [index, box] of boxes.entries())
        for (const other of boxes.slice(index + 1)) expect(boxesOverlap(box, other)).toBe(false)
    },
  )

  it.prop([priced, flatAxis], SCENE_RUNS)(
    "captions each group with its run's name and its value or span on the flat metric",
    (list, flat) => {
      const data = plotData(list, flat)
      const chartScene = barScene(list, { flat })

      for (const { series, fixed } of barGroups(data, flat)) {
        const caption = [0, 1].flatMap(
          (line) => label(chartScene, `${series.key}:name:${line}`)?.text ?? [],
        )

        if (caption.some((line) => line.endsWith("…")))
          for (const line of caption) expect(series.label).toContain(line.replace(/…$/, ""))
        else expect(caption.join(" ")).toBe(series.label)
        expect(label(chartScene, `${series.key}:fixed`)?.text).toBe(
          fixed.min === fixed.max
            ? formatPrice(fixed.min)
            : `${formatPrice(fixed.min)}–${formatPrice(fixed.max)}`,
        )
      }
      // The groups are models, so the axis title says so rather than reading as a price scale.
      const title = metricAxisLabel("price", "artificialAnalysis", info)

      expect(renderChartSvg(chartScene, { ariaLabel: "Bars" })).toContain(
        `Models, sorted by ${title[0].toLowerCase()}${title.slice(1)}`,
      )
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
  )("dims every other model's groups while one model is highlighted", ([list, picked]) => {
    const data = plotData(list)
    const chartScene = barScene(list, { highlight: picked.model })

    for (const point of data.points) {
      const opacity = bar(chartScene, point.id).style?.opacity

      // Every harness of the highlighted model stays lit, as its picker pill is one model.
      if (point.model.model === picked.model) expect(opacity).toBe(1)
      else expect(opacity).toBeLessThan(1)
    }
  })
})

describe("bar layout", () => {
  const layoutCase = fc.record({
    data: priced.map((list) => plotData(list)),
    left: fc.integer({ min: 0, max: 200 }),
    // Often narrower than the groups' minimum cells, as on a phone before the chart scrolls.
    width: fc.oneof(fc.integer({ min: 0, max: 600 }), fc.integer({ min: 0, max: 4000 })),
  })

  // Regression: 22ea00a, a plot too narrow for every group's minimum cell overflowed it.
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
        // A caption keeps a readable cell however many bars its neighbours have.
        expect(cell.right - cell.left).toBeGreaterThanOrEqual(64 - 1e-9)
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

  // Regression: 22ea00a, too narrow a plot jumped to the widest bars.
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

  it.prop([priced, fc.array(name, { minLength: 7, maxLength: 7 }), flatAxis], SCENE_RUNS)(
    "writes every name whole on a phone, with each group inside the width it asks for",
    (list, names, flat) => {
      const ids = [...new Set(list.map((model) => model.model))]
      const renamed = list.map((model) => ({
        ...model,
        displayName: names[ids.indexOf(model.model)],
      }))
      const data = plotData(renamed, flat)
      const spread = flat === "x" ? "y" : "x"
      const phoneWidth = phoneBarsMinWidth(data, spread, (value) =>
        formatMetric(
          value,
          data.metrics[spread]!,
          spread === "y" ? "terminalBench" : "artificialAnalysis",
          info,
        ),
      )
      const chartScene = barScene(renamed, { flat, phoneWidth })

      for (const series of data.series) {
        const lines = [0, 1].flatMap(
          (index) => label(chartScene, `${series.key}:name:${index}`) ?? [],
        )

        expect(lines.map((line) => line.text).join(" ")).toBe(series.label)
        for (const line of lines) {
          const half = NARROW_LABEL_TYPE.width(line.text, line.fontSize ?? 0) / 2

          expect(line.x - half).toBeGreaterThanOrEqual(0)
          expect(line.x + half).toBeLessThanOrEqual(phoneWidth)
        }
      }
    },
  )

  it.prop([name])("keeps a name that fits on one line", (text) => {
    expect(captionLines(text, 10_000)).toEqual([text])
  })

  it.prop([name, fc.integer({ min: 20, max: 400 })])(
    "splits between words where the longer line comes out shortest",
    (text, width) => {
      const lines = captionLines(text, width)
      const words = text.split(" ")

      if (lines.length !== 2 || lines.some((line) => line.endsWith("…"))) return
      for (let index = 1; index < words.length; index += 1)
        expect(longest(lines)).toBeLessThanOrEqual(
          longest([words.slice(0, index).join(" "), words.slice(index).join(" ")]),
        )
    },
  )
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
      else if (/^\d+k$/.test(value)) expect(letter).toBe(value.toUpperCase())
      else expect(letter).toMatch(/^[A-Z][a-z]?$/)
    },
  )

  it.prop([fc.uniqueArray(level, { minLength: 2 })])(
    "gives two effort levels of one model two different letters",
    (levels) => {
      const letters = levels
        .filter((value) => value !== "default" && value !== "unknown")
        .map((value) => effortLetter(effortLabel("on", value)))

      expect(new Set(letters).size).toBe(letters.length)
    },
  )
})
