import { describe, expect } from "vitest"
import { fc, it } from "@fast-check/vitest"

import { modelsArb } from "#/ui/lib/chart-test-arbitraries"
import {
  axisTicks,
  buildPlotData,
  describePlot,
  logAllowed,
  logTicks,
  metricTicks,
  padDomain,
  plotQuality,
  timeTicks,
  type AxisScale,
  type PlotAxis,
  type PlotDomain,
} from "#/ui/lib/comparison-plot-data"
import { METRIC_CONFIG } from "#/ui/lib/metrics"

const XY = { x: "cost", y: "score" } as const
const XYZ = { x: "cost", y: "score", z: "speed" } as const
const AXES = ["x", "y", "z"] as const

const plotMetrics = fc.constantFrom<{ x: "cost"; y: "score"; z?: "speed" }>(XY, XYZ)
const someMissing = modelsArb(["cost", "score", "speed"], { missing: true, maxLength: 20 })
const measured = modelsArb(["cost", "score", "speed"], { maxLength: 20 })
const harnessed = modelsArb(["cost", "score"], {
  maxLength: 20,
  configurations: ["agent A", "agent B"],
})
const scale = fc.constantFrom<AxisScale>("linear", "log")
const perAxis = <T>(arb: fc.Arbitrary<T>) =>
  fc.record({ x: arb, y: arb, z: arb }, { requiredKeys: [] })

/** A domain as an axis meets one: never tiny enough to round away, never beyond 1e9. */
const domain = fc
  .tuple(
    fc.oneof(fc.constant(0), fc.double({ min: -1e4, max: 1e4, noNaN: true })),
    fc.double({ min: 1e-3, max: 1e5, noNaN: true }),
  )
  .map(([min, span]): PlotDomain => ({ min, max: min + span }))
const positiveDomain = fc
  .tuple(
    fc.double({ min: 1e-3, max: 1e5, noNaN: true }),
    fc.double({ min: 1.5, max: 1e6, noNaN: true }),
  )
  .map(([min, factor]): PlotDomain => ({ min, max: min * factor }))
const durationDomain = fc
  .tuple(
    fc.double({ min: -600, max: 1e5, noNaN: true }),
    fc.double({ min: 1, max: 1e5, noNaN: true }),
  )
  .map(([min, span]): PlotDomain => ({ min, max: min + span }))
const tickCount = fc.integer({ min: 2, max: 10 })

/** Whether a number is 1, 2 or 5 times a power of ten, as far as floats can say. */
function isRoundStep(value: number) {
  const mantissa = value / 10 ** Math.floor(Math.log10(value) + 1e-9)

  return [1, 2, 5, 10].some((round) => Math.abs(mantissa - round) < 1e-6)
}

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`

function expectInside(ticks: ReadonlyArray<number>, { min, max }: PlotDomain) {
  // The tick generators let a tick overshoot by a millionth of a step to absorb float noise.
  const slack = (max - min) * 1e-6

  for (const tick of ticks) {
    expect(tick).toBeGreaterThanOrEqual(min - slack)
    expect(tick).toBeLessThanOrEqual(max + slack)
  }
  for (let index = 1; index < ticks.length; index += 1)
    expect(ticks[index]).toBeGreaterThan(ticks[index - 1])
}

describe("buildPlotData", () => {
  it.prop([someMissing, plotMetrics])(
    "keeps the variants measured on every axis, in input order, and counts the rest",
    (models, metrics) => {
      const data = buildPlotData(models, metrics)
      const axes = metrics.z == null ? (["x", "y"] as const) : AXES
      const kept = models.filter((model) =>
        axes.every((axis) => model[METRIC_CONFIG[metrics[axis]!].dataKey] != null),
      )

      expect(data.points.map((point) => point.model)).toEqual(kept)
      expect(data.points.map((point) => point.index)).toEqual(kept.map((_, index) => index))
      expect(data.excludedCount).toBe(models.length - kept.length)
      expect(data.modelCount).toBe(new Set(kept.map((model) => model.model)).size)
      expect(data.axes).toEqual(axes)
      expect(data.is3D).toBe(metrics.z != null)
      expect(data.pointById.size).toBe(data.points.length)
      for (const point of data.points) {
        expect(data.pointById.get(point.id)).toBe(point)
        expect(point.logoUrl).toBe(point.model.logoUrl)
        expect(point.label).toBe(
          point.model.effort === "default"
            ? point.model.displayName
            : `${point.model.displayName} [${point.model.effort}]`,
        )
      }
    },
  )

  it.prop([measured, plotMetrics, perAxis(scale)])(
    "places each point in 0–1 over its own axis's domain, in value order",
    (models, metrics, scales) => {
      const data = buildPlotData(models, metrics, {}, scales)

      for (const axis of data.axes) {
        const values = data.points.map((point) => point.values[axis])
        const { min, max } = data.domains[axis]

        if (values.length === 0) expect(data.domains[axis]).toEqual({ min: 0, max: 1 })
        else expect([min, max]).toEqual([Math.min(...values), Math.max(...values)])

        // Values a log axis cannot tell apart, such as 999.9999999999985 and 1000, sit as one.
        const flat = data.scales[axis] === "log" ? Math.log10(min) === Math.log10(max) : min === max

        for (const left of data.points) {
          expect(left.unit[axis]).toBeGreaterThanOrEqual(0)
          expect(left.unit[axis]).toBeLessThanOrEqual(1 + 1e-12)
          if (flat) expect(left.unit[axis]).toBe(0.5)
          else if (left.values[axis] === min) expect(left.unit[axis]).toBe(0)
          // A log axis places a point by its decades from the low end: $1 sits a third of the
          // way from $0.10 to $100.
          else if (data.scales[axis] === "log")
            expect(left.unit[axis]).toBeCloseTo(
              Math.log10(left.values[axis] / min) / Math.log10(max / min),
            )
          for (const right of data.points) {
            if (left.values[axis] < right.values[axis])
              expect(left.unit[axis]).toBeLessThanOrEqual(right.unit[axis])
          }
        }
      }
      if (!data.is3D) {
        expect(data.domains.z).toEqual({ min: 0, max: 1 })
        for (const point of data.points) expect([point.values.z, point.unit.z]).toEqual([0, 0])
      }
    },
  )

  it.prop([measured, plotMetrics])(
    "groups each model's efforts into one run, ordered by effort and named at high or the top effort",
    (models, metrics) => {
      const data = buildPlotData(models, metrics)

      expect(
        data.series.flatMap((series) => series.points).toSorted((a, b) => a.index - b.index),
      ).toEqual(data.points)
      expect(new Set(data.series.map((series) => series.key)).size).toBe(data.series.length)
      for (const series of data.series) {
        const orders = series.points.map((point) => point.model.effortOrder)
        const high = series.points.find((point) => point.model.effort === "high")
        const top = series.points.at(-1)!

        for (const point of series.points) expect(point.seriesKey).toBe(series.key)
        expect(orders).toEqual(orders.toSorted((left, right) => left - right))
        expect(series.anchorId).toBe((high ?? top).id)
      }
    },
  )

  it.prop([harnessed])(
    "keeps each harness its own run, naming the harness only where two runs share a name",
    (models) => {
      const data = buildPlotData(models, XY)

      for (const series of data.series) {
        const { model, displayName, configuration } = series.points[0].model
        const twins = data.series.filter(
          (other) => other.points[0].model.displayName === displayName,
        )

        expect(series.key).toBe(configuration ? `${model}/${configuration}` : model)
        for (const point of series.points) expect(point.model.configuration).toBe(configuration)
        expect(series.label).toBe(
          configuration && twins.length > 1 ? `${displayName} (${configuration})` : displayName,
        )
      }
    },
  )

  it.prop([measured])("alternates label placement between runs of the same vendor", (models) => {
    const data = buildPlotData(models, XY)
    const seen = new Map<string | null, number>()

    for (const series of data.series) {
      const vendor = series.points[0].model.vendor
      const occurrence = seen.get(vendor) ?? 0

      expect(series.labelPlacement).toBe(occurrence % 2 === 0 ? "top" : "bottom")
      seen.set(vendor, occurrence + 1)
    }
  })

  it.prop([measured, plotMetrics, perAxis(fc.boolean()), perAxis(scale)])(
    "draws log only where the reader asked for it and the axis allows it",
    (models, metrics, ratio, scales) => {
      const data = buildPlotData(models, metrics, ratio, scales)

      for (const axis of AXES) {
        const metric = data.metrics[axis]
        const isRatio = metric != null && (ratio[axis] ?? METRIC_CONFIG[metric].ratio === true)
        const allowed = logAllowed(
          isRatio,
          data.points.map((point) => point.values[axis]),
        )

        expect(data.logAllowed[axis]).toBe(allowed)
        expect(data.scales[axis]).toBe(allowed && scales[axis] === "log" ? "log" : "linear")
      }
    },
  )
})

describe("logAllowed", () => {
  const values = fc.array(fc.oneof(fc.constant(0), fc.double({ min: -100, max: 1e4, noNaN: true })))

  it.prop([fc.boolean(), values])(
    "allows log for a ratio metric with two distinct values, all positive, in any order",
    (ratio, list) => {
      const allowed = logAllowed(ratio, list)

      expect(logAllowed(ratio, [...list, ...list].toReversed())).toBe(allowed)
      if (!ratio || list.some((value) => value <= 0) || new Set(list).size < 2)
        expect(allowed).toBe(false)
      else expect(allowed).toBe(true)
    },
  )
})

describe("padDomain", () => {
  it.prop([domain, fc.double({ min: 0.01, max: 1, noNaN: true })])(
    "widens a domain on both sides, never taking a positive one below zero",
    (input, ratio) => {
      const padded = padDomain(input, ratio)

      expect(padded.min).toBeLessThan(input.min)
      expect(padded.max).toBeGreaterThan(input.max)
      if (input.min > 0) expect(padded.min).toBeGreaterThanOrEqual(0)
      else expect(padded.max - padded.min).toBeCloseTo((input.max - input.min) * (1 + 2 * ratio))
    },
  )

  it.prop([
    fc.double({ min: -1e4, max: 1e4, noNaN: true }),
    fc.double({ min: 0.01, max: 1, noNaN: true }),
  ])("gives a flat domain some width", (value, ratio) => {
    const padded = padDomain({ min: value, max: value }, ratio)

    expect(padded.min).toBeLessThan(value)
    expect(padded.max).toBeGreaterThan(value)
  })

  it.prop([positiveDomain, fc.double({ min: 0.01, max: 1, noNaN: true })])(
    "widens a log domain by a share of its decades, never reaching zero",
    (input, ratio) => {
      const padded = padDomain(input, ratio, "log")
      const decades = Math.log10(input.max / input.min)

      expect(padded.min).toBeGreaterThan(0)
      expect(Math.log10(input.min / padded.min)).toBeCloseTo(decades * ratio)
      expect(Math.log10(padded.max / input.max)).toBeCloseTo(decades * ratio)
    },
  )
})

describe("axisTicks", () => {
  it.prop([domain, tickCount])(
    "steps evenly by a round value inside the domain",
    (input, count) => {
      const ticks = axisTicks(input, count)
      const step = ticks[1] - ticks[0]

      expectInside(ticks, input)
      expect(ticks.length).toBeGreaterThanOrEqual(1)
      expect(ticks.length).toBeLessThanOrEqual(2 * count + 1)
      if (ticks.length < 2) return
      expect(isRoundStep(step)).toBe(true)
      for (let index = 1; index < ticks.length; index += 1)
        expect(ticks[index] - ticks[index - 1]).toBeCloseTo(step, 6)
    },
  )

  it.prop([fc.double({ min: -1e4, max: 1e4, noNaN: true }), tickCount])(
    "collapses to a single value for a flat domain",
    (value, count) => {
      expect(axisTicks({ min: value, max: value }, count)).toEqual([value])
    },
  )
})

describe("timeTicks", () => {
  it.prop([durationDomain, tickCount])(
    "steps by a clock interval, never below zero seconds",
    (input, count) => {
      const ticks = timeTicks(input, count)
      const clock = [
        1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10_800, 21_600, 43_200,
      ]

      expectInside(ticks, { min: Math.max(0, input.min), max: input.max })
      expect(ticks.length).toBeLessThanOrEqual(count + 1)
      if (ticks.length < 2) return
      const step = ticks[1] - ticks[0]

      expect(clock.includes(step) || step % 86_400 === 0).toBe(true)
      for (const tick of ticks) expect(tick % step).toBe(0)
    },
  )
})

describe("logTicks", () => {
  it.prop([positiveDomain, fc.integer({ min: 3, max: 6 })])(
    "ticks powers of ten across several decades and 2× or 5× steps across fewer",
    (input, count) => {
      const ticks = logTicks("cost", input, count)
      const exponent = Math.floor(Math.log10(input.min))
      const decades = Array.from({ length: 12 }, (_, index) => 10 ** (exponent + index)).filter(
        (power) => power >= input.min && power <= input.max,
      ).length

      expectInside(ticks, input)
      expect(ticks.length).toBeGreaterThanOrEqual(2)
      if (decades >= 3) for (const tick of ticks) expect(Math.log10(tick) % 1).toBeCloseTo(0)
      // With no 2× or 5× step inside a narrow span, it falls back to linear steps.
      else if (!ticks.every(isRoundStep)) expect(ticks).toEqual(axisTicks(input, count))
    },
  )

  it.prop([
    fc
      .tuple(
        fc.double({ min: 2, max: 1e4, noNaN: true }),
        fc.double({ min: 1.5, max: 1e4, noNaN: true }),
      )
      .map(([min, factor]): PlotDomain => ({ min, max: min * factor })),
    fc.integer({ min: 3, max: 6 }),
  ])("ticks a duration on clock steps inside the domain", (input, count) => {
    const ticks = logTicks("duration", input, count)

    expectInside(ticks, input)
    expect(ticks.length).toBeGreaterThanOrEqual(1)
    // Several clock decades inside the axis: it ticks those alone, never 1-2-5 seconds.
    const decades = [1, 10, 60, 600, 3600, 36_000, 86_400, 864_000]
    if (decades.filter((tick) => tick >= input.min && tick <= input.max).length >= 3)
      for (const tick of ticks) expect(decades).toContain(tick)
  })
})

describe("metricTicks", () => {
  it.prop([
    fc.constantFrom("cost" as const, "duration" as const, null),
    positiveDomain,
    tickCount,
    scale,
  ])(
    "uses log steps on a log axis, clock steps for durations and round steps otherwise",
    (metric, input, count, axisScale) => {
      expect(metricTicks(metric, input, count, axisScale)).toEqual(
        axisScale === "log"
          ? logTicks(metric, input, count)
          : metric === "duration"
            ? timeTicks(input, count)
            : axisTicks(input, count),
      )
    },
  )
})

describe("describePlot", () => {
  it.prop([measured, plotMetrics, perAxis(scale)])(
    "names the models, variants and every active axis with its scale",
    (models, metrics, scales) => {
      const data = buildPlotData(models, metrics, {}, scales)
      const text = describePlot(data)

      expect(text.endsWith(". Use arrow keys to move between points.")).toBe(true)
      expect(text).toContain(
        `${data.is3D ? "3D" : "2D"} scatter plot of ${plural(data.modelCount, "model")}`,
      )
      expect(text).toContain(`(${plural(data.points.length, "effort variant")})`)
      for (const axis of data.axes) {
        const caption = `${axis.toUpperCase()} ${METRIC_CONFIG[data.metrics[axis]!].label}`

        expect(text).toContain(data.scales[axis] === "log" ? `${caption} on a log scale` : caption)
      }
      expect(text.split("on a log scale").length - 1).toBe(
        data.axes.filter((axis) => data.scales[axis] === "log").length,
      )
    },
  )
})

describe("plotQuality", () => {
  it.prop([measured, plotMetrics])(
    "calls a comparison meaningful only with two models and no flat axis",
    (models, metrics) => {
      const data = buildPlotData(models, metrics)
      const quality = plotQuality(data)
      const distinct = (axis: PlotAxis) =>
        new Set(data.points.map((point) => point.values[axis])).size

      expect(quality.flatAxes).toEqual(data.axes.filter((axis) => distinct(axis) < 2))
      expect(quality.meaningful).toBe(data.modelCount > 1 && quality.flatAxes.length === 0)
      expect(quality.distinctPoints).toBeLessThanOrEqual(data.points.length)
      for (const axis of quality.axes) {
        expect(axis.distinctValues).toBe(distinct(axis.axis))
        expect(axis.largestShare).toBeLessThanOrEqual(1)
      }
    },
  )
})
