import { describe, expect } from "vitest"
import { fc, it } from "@fast-check/vitest"

import type { Model } from "#/ui/lib/model-view"

import { makeModel, modelsArb } from "#/ui/lib/chart-test-arbitraries"
import { buildPlotData } from "#/ui/lib/comparison-plot-data"
import { barGroups, isFlat, stackedAxis } from "#/ui/lib/stacking"

const pair = fc.constantFrom(
  { x: "price", y: "score" } as const,
  { x: "cost", y: "score" } as const,
  { x: "price", y: "cost" } as const,
)
/**
 * Token price is the same for every effort of a model; score and cost are not, though a
 * few values each make runs flat on one axis or the other often enough to tie.
 */
const models = modelsArb(["price", "score", "cost"], {
  perModel: ["price"],
  maxLength: 20,
  value: fc.integer({ min: 1, max: 3 }),
})

function run(model: string, scores: Array<number>, costs: Array<number>): Array<Model> {
  return scores.map((score, index) =>
    makeModel({
      model,
      effort: ["low", "medium", "high", "xhigh"][index],
      effortOrder: index,
      score,
      costPerTask: costs[index],
      costPerMTokens: 4,
    }),
  )
}

describe("stacked axis detection", () => {
  it.prop([models])("flags token price, which every effort of a model shares", (list) => {
    const data = buildPlotData(list, { x: "price", y: "score" })
    const climbs = data.series.some((series) => !isFlat(series, "y"))

    expect(stackedAxis(data)).toBe(climbs ? "x" : null)
    expect(stackedAxis(buildPlotData(list, { x: "score", y: "price" }))).toBe(climbs ? "y" : null)
  })

  it.prop([models, pair])("names the same stack with the axes swapped", (list, metrics) => {
    const swap = { x: "y", y: "x" } as const
    const axis = stackedAxis(buildPlotData(list, metrics))
    const swapped = stackedAxis(buildPlotData(list, { x: metrics.y, y: metrics.x }))

    expect(swapped).toBe(axis == null ? null : swap[axis])
  })

  it.prop([models, pair, fc.integer({ min: 2, max: 4 }), fc.integer({ min: 1, max: 9 })])(
    "ignores a run that sits on one spot",
    (list, metrics, efforts, value) => {
      const still = run(
        "still",
        Array.from({ length: efforts }, () => value),
        Array.from({ length: efforts }, () => value),
      )

      expect(stackedAxis(buildPlotData([...list, ...still], metrics))).toBe(
        stackedAxis(buildPlotData(list, metrics)),
      )
    },
  )

  it.prop([models, pair])("needs a model with several efforts, and a 2D plot", (list, metrics) => {
    const single = list.filter(
      (model, index) => list.findIndex((other) => other.model === model.model) === index,
    )

    expect(stackedAxis(buildPlotData(single, metrics))).toBeNull()
    expect(stackedAxis(buildPlotData(list, { ...metrics, z: "speed" }))).toBeNull()
  })

  it.prop([
    fc.integer({ min: 0, max: 4 }),
    fc.integer({ min: 0, max: 4 }),
    fc.integer({ min: 0, max: 2 }),
    fc.integer({ min: 1, max: 9 }),
  ])("picks the axis most runs stack on, and none on an even split", (onX, onY, still, value) => {
    const climb = [value, value + 1]
    const level = [value, value]
    const data = buildPlotData(
      [
        ...Array.from({ length: onX }, (_, index) => run(`x${index}`, climb, level)),
        ...Array.from({ length: onY }, (_, index) => run(`y${index}`, level, climb)),
        ...Array.from({ length: still }, (_, index) => run(`still${index}`, level, level)),
      ].flat(),
      { x: "cost", y: "score" },
    )

    expect(stackedAxis(data)).toBe(onX > onY ? "x" : onY > onX ? "y" : null)
  })
})

describe("bar groups", () => {
  it.prop([models, fc.constantFrom("x" as const, "y" as const)])(
    "orders every model once along the flat metric, best result first on a tie",
    (list, flat) => {
      const data = buildPlotData(
        list,
        flat === "x" ? { x: "price", y: "cost" } : { x: "cost", y: "price" },
      )
      const spread = flat === "x" ? "y" : "x"
      const groups = barGroups(data, flat)
      const best = (index: number) =>
        Math.max(...groups[index].series.points.map((point) => point.values[spread]))

      expect(
        groups.map((group) => group.series).toSorted((a, b) => a.key.localeCompare(b.key)),
      ).toEqual(data.series.toSorted((a, b) => a.key.localeCompare(b.key)))
      for (const [index, { series, fixed }] of groups.entries()) {
        const values = series.points.map((point) => point.values[flat])

        expect(fixed).toEqual({ min: Math.min(...values), max: Math.max(...values) })
        if (index === 0) continue
        const previous = groups[index - 1].fixed

        expect(previous.min).toBeLessThanOrEqual(fixed.min)
        if (previous.min === fixed.min) expect(previous.max).toBeLessThanOrEqual(fixed.max)
        if (previous.min === fixed.min && previous.max === fixed.max)
          expect(best(index - 1)).toBeGreaterThanOrEqual(best(index))
      }
    },
  )
})
