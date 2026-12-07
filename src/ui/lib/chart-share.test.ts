import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import type { Model } from "#/ui/lib/model-view"
import type { Metric } from "#/ui/lib/metrics"

import { ProvidersService } from "#/server/services/providers"
import { coversText } from "#/ui/lib/chart-image"
import { plotCsv, shareFilename, shareTitle } from "#/ui/lib/chart-share"
import { buildPlotData } from "#/ui/lib/comparison-plot-data"
import { METRIC_CONFIG, METRICS, metricRecord } from "#/ui/lib/metrics"

const info = ProvidersService.info()

function makeModel({
  model,
  effort = "default",
  effortOrder = 0,
  score = 50,
  costPerTask = 10,
  tokensPerSecond = null,
  displayName = model[0].toUpperCase() + model.slice(1),
  configuration,
}: Partial<Model> & { model: string }): Model {
  return {
    ...metricRecord<number | null>(() => null),
    model,
    displayName,
    vendor: "openai",
    releaseDate: null,
    chartColor: "oklch(0.62 0.15 339)",
    logoUrl: null,
    mode: effort === "default" ? "unknown" : "on",
    level: effort === "default" ? "unknown" : effort,
    effort,
    effortOrder,
    score,
    costPerTask,
    tokensPerSecond,
    configuration,
    sources: metricRecord<Model["sources"]["score"]>(() => null),
  }
}

/** A strict RFC 4180 reader: a quote opens only a whole cell, and a closed one ends it. */
function parseCsv(text: string) {
  const rows: Array<Array<string>> = [[]]
  let cell = ""
  let state: "start" | "plain" | "quoted" | "closed" = "start"
  const endCell = () => {
    rows.at(-1)!.push(cell)
    cell = ""
    state = "start"
  }

  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (state === "quoted") {
      if (char !== '"') cell += char
      else if (text[i + 1] === '"') {
        cell += '"'
        i++
      } else state = "closed"
    } else if (char === ",") endCell()
    else if (char === "\r" && text[i + 1] === "\n") {
      endCell()
      rows.push([])
      i++
    } else if (state === "closed" || char === "\r" || char === "\n")
      throw new Error(`stray ${JSON.stringify(char)} at ${i}`)
    else if (char === '"') {
      if (state !== "start") throw new Error(`quote inside a plain cell at ${i}`)
      state = "quoted"
    } else {
      cell += char
      state = "plain"
    }
  }
  if (state === "quoted") throw new Error("unclosed quote")
  endCell()

  return rows
}

/** Text that trips CSV quoting and spreadsheet formulas, mixed with ordinary text. */
const awkwardText = fc.oneof(
  fc.string(),
  fc.string({
    unit: fc.constantFrom("a", " ", '"', ",", "\n", "\r", "\t", "=", "+", "-", "@", "'"),
  }),
)

const finite = fc
  .double({ noNaN: true, noDefaultInfinity: true })
  .filter((value) => !Object.is(value, -0))

const axesArbitrary = fc
  .uniqueArray(fc.constantFrom(...METRICS), { minLength: 2, maxLength: 3 })
  .map(([x, y, z]) => ({ x, y, z }))

const modelsArbitrary = (metrics: ReadonlyArray<Metric>) =>
  fc.array(
    fc.record({
      model: fc.constantFrom("alpha", "beta", "gamma"),
      displayName: awkwardText,
      effort: awkwardText,
      effortOrder: fc.integer({ min: 0, max: 5 }),
      configuration: fc.option(awkwardText, { nil: undefined }),
      values: fc.tuple(...metrics.map(() => finite)),
    }),
    { maxLength: 8 },
  )

const FORMULA_START = ["=", "+", "-", "@", "\t", "\r"]

describe("chart share text", () => {
  it("titles the comparison vertical metric first", () => {
    const models = [makeModel({ model: "alpha", tokensPerSecond: 80 })]

    expect(shareTitle(buildPlotData(models, { x: "cost", y: "score" }))).toBe("Score vs Task cost")
    expect(shareTitle(buildPlotData(models, { x: "cost", y: "score", z: "speed" }))).toBe(
      "Score vs Task cost vs Output speed",
    )
  })

  it.prop([axesArbitrary, axesArbitrary, fc.constantFrom("csv" as const, "png" as const)])(
    "names files after the metrics compared, safely, and never two comparisons alike",
    (first, second, extension) => {
      const filename = (axes: typeof first) => shareFilename(buildPlotData([], axes), extension)
      const sameComparison = first.x === second.x && first.y === second.y && first.z === second.z

      expect(filename(first)).toMatch(new RegExp(`^ai-empirically(-[a-z0-9]+)+\\.${extension}$`))
      expect(filename(first).split("-vs-")).toHaveLength(first.z == null ? 2 : 3)
      expect(filename(first) === filename(second)).toBe(sameComparison)
      expect(shareTitle(buildPlotData([], first))).toBe(
        [first.y, first.x, first.z]
          .filter((metric) => metric != null)
          .map((metric) => METRIC_CONFIG[metric].label)
          .join(" vs "),
      )
    },
  )
})

describe("plot CSV", () => {
  it("writes raw values per effort, grouped by model in effort order", () => {
    const models = [
      makeModel({ model: "alpha", effort: "high", effortOrder: 3, score: 60, costPerTask: 6 }),
      makeModel({ model: "alpha", effort: "low", effortOrder: 1, score: 40.25, costPerTask: 2 }),
      makeModel({ model: "beta", displayName: 'Beta "Pro", v2', score: 52, costPerTask: 12 }),
    ]
    const csv = plotCsv(
      buildPlotData(models, { x: "cost", y: "score" }),
      { x: "deepswe", y: "deepswe" },
      info,
    )
    const [header, ...rows] = csv.split("\r\n")

    expect(header).toBe(
      `Model,Vendor,Effort,Task cost ($/task) [${info.displayNames.deepswe}],Score (%) [${info.displayNames.deepswe}]`,
    )
    expect(rows).toEqual([
      "Alpha,OpenAI,low,2,40.25",
      "Alpha,OpenAI,high,6,60",
      '"Beta ""Pro"", v2",OpenAI,default,12,52',
    ])
  })

  it.prop([
    axesArbitrary.chain((axes) =>
      fc.tuple(
        fc.constant(axes),
        modelsArbitrary(Object.values(axes).filter((metric) => metric != null)),
      ),
    ),
  ])(
    "reads back as one row per point, with every name intact, every value raw, and no cell a spreadsheet would run",
    ([axes, specs]) => {
      const metrics = [axes.x, axes.y, axes.z].filter((metric) => metric != null)
      const models = specs.map(({ values, ...spec }) => {
        const model = makeModel({ ...spec, score: null, costPerTask: null })
        metrics.forEach((metric, i) => (model[METRIC_CONFIG[metric].dataKey] = values[i]))
        return model
      })
      const data = buildPlotData(models, axes)
      const configured = models.some((model) => model.configuration)
      const [header, ...rows] = parseCsv(plotCsv(data, {}, info))
      const points = data.series.flatMap((series) => series.points)

      const labels = ["Model", "Vendor", "Effort", ...(configured ? ["Configuration"] : [])]

      expect(header.slice(0, labels.length)).toEqual(labels)
      expect(header).toHaveLength(labels.length + metrics.length)
      expect(rows).toHaveLength(points.length)
      rows.forEach((row, i) => {
        const { model, values } = points[i]
        const text = [
          model.displayName,
          "OpenAI",
          model.effort,
          ...(configured ? [model.configuration ?? ""] : []),
        ]

        expect(row).toHaveLength(header.length)
        text.forEach((written, column) => {
          expect(FORMULA_START.some((start) => row[column].startsWith(start))).toBe(false)
          expect([written, `'${written}`]).toContain(row[column])
        })
        expect(row.slice(text.length).map(Number)).toEqual(data.axes.map((axis) => values[axis]))
      })
    },
  )
})

const codePoint = fc.integer({ min: 0, max: 0x10ffff })

function hex(value: number, upper: boolean) {
  const digits = value.toString(16).padStart(4, "0")

  return upper ? digits.toUpperCase() : digits
}

describe("font subsetting", () => {
  it.prop([fc.constantFrom("", " ", "  \t"), fc.array(codePoint)])(
    "takes a face with no unicode range to cover everything",
    (range, points) => {
      expect(coversText(range, points)).toBe(true)
    },
  )

  it.prop([codePoint, codePoint, codePoint, fc.boolean(), fc.constantFrom("U+", "u+")])(
    "covers a code point inside a span, its ends included, and none outside",
    (a, b, point, upper, prefix) => {
      const [low, high] = a <= b ? [a, b] : [b, a]

      expect(coversText(`${prefix}${hex(low, upper)}-${hex(high, upper)}`, [point])).toBe(
        point >= low && point <= high,
      )
      expect(coversText(`${prefix}${hex(low, upper)}`, [point])).toBe(point === low)
    },
  )

  it.prop([fc.integer({ min: 0, max: 0x10ff }), codePoint])(
    "reads a wildcard as every code point sharing its leading digits",
    (block, point) => {
      expect(coversText(`U+${hex(block, true)}??`, [point])).toBe(point >> 8 === block)
    },
  )

  it.prop([
    fc.array(
      fc
        .tuple(codePoint, codePoint)
        .map(([a, b]) => `U+${hex(Math.min(a, b), true)}-${hex(Math.max(a, b), true)}`),
      { minLength: 1, maxLength: 4 },
    ),
    fc.array(codePoint, { maxLength: 4 }),
  ])("covers text when any of its ranges covers any of its characters", (ranges, points) => {
    expect(coversText(ranges.join(", "), points)).toBe(
      ranges.some((range) => points.some((point) => coversText(range, [point]))),
    )
  })
})
