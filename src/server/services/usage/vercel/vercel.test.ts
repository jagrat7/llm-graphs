import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"

import { USAGE_WINDOW_DAYS } from "#/packages/contracts"

import { parseVercelExport, vercelBoard, type VercelModality, type VercelRow } from "./vercel"

const NAMES = ["Alpha 1", "Beta 2", "Gamma 3", "Delta 4", "Other"]
const MODALITIES: Array<VercelModality> = ["text", "image", "video"]
const METRICS = { text: "tokens", image: "imageCount", video: "videoCount" }

function date(step: number) {
  return new Date(Date.UTC(2026, 10, 1 + step)).toISOString().slice(0, 10)
}

/** Each day lists some of the names, their shares adding to 100 as the export's do. */
const days = fc
  .integer({ min: 1, max: 20 })
  .chain((length) =>
    fc.array(
      fc.subarray(NAMES, { minLength: 1 }).chain((names) =>
        fc
          .array(fc.integer({ min: 1, max: 1000 }), {
            minLength: names.length,
            maxLength: names.length,
          })
          .map((weights) => ({ names, weights })),
      ),
      { minLength: length, maxLength: length },
    ),
  )
  .map((each) =>
    each.flatMap(({ names, weights }, step): Array<VercelRow> => {
      const total = weights.reduce((sum, weight) => sum + weight, 0)
      return names.map((name, index) => ({
        date: date(step),
        name,
        share: (weights[index] / total) * 100,
      }))
    }),
  )

const modality = fc.constantFrom(...MODALITIES)

it.prop([days, modality])(
  "keeps shares within 0 and 100, and each day's models within what Other leaves",
  (rows, which) => {
    const board = vercelBoard(rows, which)
    if (board == null) return

    for (const row of board.rows) {
      expect(row.value).toBeGreaterThan(0)
      expect(row.value).toBeLessThanOrEqual(100 + 1e-9)
      expect(row.series).toHaveLength(board.days.length)
      for (const share of row.series ?? []) {
        if (share == null) continue
        expect(share).toBeGreaterThanOrEqual(0)
        expect(share).toBeLessThanOrEqual(100 + 1e-9)
      }
    }
    board.days.forEach((day, index) => {
      const sum = board.rows.reduce((total, row) => total + (row.series?.[index] ?? 0), 0)
      const other = rows
        .filter((row) => row.date === day && row.name === "Other")
        .reduce((total, row) => total + row.share, 0)
      expect(sum + other).toBeLessThanOrEqual(100 + 1e-9)
    })
    expect(board.rows.map((row) => row.value)).toEqual(
      board.rows.map((row) => row.value).toSorted((left, right) => right - left),
    )
  },
)

it.prop([days, modality])("never lists Other as a model", (rows, which) => {
  const board = vercelBoard(rows, which)
  expect(board?.rows.some((row) => row.name.toLowerCase() === "other") ?? false).toBe(false)
  expect(board?.days.length ?? 0).toBeLessThanOrEqual(new Set(rows.map((row) => row.date)).size)
})

it.prop([days, modality])(
  "is null on a day a model isn't listed and its share on a day it is",
  (rows, which) => {
    const board = vercelBoard(rows, which)
    if (board == null) return

    for (const row of board.rows) {
      board.days.forEach((day, index) => {
        const listed = rows.filter((each) => each.date === day && each.name === row.name)
        const expected =
          listed.length === 0 ? null : listed.reduce((sum, each) => sum + each.share, 0)
        const share = row.series?.[index]
        if (expected == null) expect(share).toBeNull()
        else expect(share).toBeCloseTo(expected, 9)
      })
    }
  },
)

it.prop([days, modality])(
  "values a model by its last days, counting the days it isn't listed as zero",
  (rows, which) => {
    const board = vercelBoard(rows, which)
    if (board == null) return

    const recent = board.days.slice(-USAGE_WINDOW_DAYS)
    expect(board.window).toEqual({ from: recent[0], to: recent.at(-1) })
    expect(board.asOf).toBe(board.days.at(-1))
    for (const row of board.rows) {
      const sum = rows
        .filter((each) => each.name === row.name && recent.includes(each.date))
        .reduce((total, each) => total + each.share, 0)
      expect(row.value).toBeCloseTo(sum / recent.length, 9)
    }
  },
)

it.prop([
  fc.array(
    fc.record({
      date: fc.constantFrom(date(0), date(1)),
      name: fc.constantFrom(...NAMES),
      metric: fc.constantFrom("tokens", "requests", "spend", "imageCount", "videoCount"),
      share_percent: fc.double({ min: -50, max: 150, noNaN: true }),
    }),
  ),
  modality,
])("takes only the modality's own metric, with shares held to 0 and 100", (rows, which) => {
  const parsed = parseVercelExport({ rows }, which)

  expect(parsed).toHaveLength(rows.filter((row) => row.metric === METRICS[which]).length)
  for (const row of parsed) {
    expect(row.share).toBeGreaterThanOrEqual(0)
    expect(row.share).toBeLessThanOrEqual(100)
  }
})

it.prop([
  fc.array(
    fc.record({
      date: fc.constantFrom(date(0), date(1)),
      name: fc.constantFrom(...NAMES.filter((name) => name !== "Other")),
      share: fc.double({ min: 0, max: 100, noNaN: true }),
    }),
    { minLength: 1 },
  ),
  modality,
])(
  "fills a board for its own modality: text in tokens, image and video in generations",
  (rows, which) => {
    const board = vercelBoard(rows, which)

    expect([board?.source, board?.kind, board?.cadence]).toEqual(["vercel", "api", "day"])
    expect(board?.category).toBe(which === "text" ? null : which)
    expect(board?.unit).toBe(which === "text" ? "tokenShare" : "generationShare")
  },
)
