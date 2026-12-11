import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import { USAGE_WINDOW_DAYS } from "#/packages/contracts"

import { changeOf } from "./boards"
import type { RankedBoard, UsageBoard, UsageSourceName } from "./usage.types"
import { buildView } from "./view"

const NAMES = ["Alpha 1", "Beta 2", "Gamma 3", "Delta 4", "Epsilon 5", "Zeta 6"]
const NO_CATALOG = { entries: [], logos: {} }

/** Every other day from Nov 1, so a test can slip a day in between any two. */
function date(step: number) {
  return new Date(Date.UTC(2026, 10, 1 + step)).toISOString().slice(0, 10)
}

const share = fc.option(fc.double({ min: 0, max: 100, noNaN: true }), { nil: null })

function tokenBoard(
  source: UsageSourceName,
  days: Array<string>,
  rows: Array<{ name: string; series: Array<number | null> }>,
): UsageBoard {
  return {
    source,
    kind: "api",
    category: null,
    unit: "tokenShare",
    cadence: "day",
    days,
    window: { from: days[0], to: days.at(-1)! },
    asOf: days.at(-1)!,
    rows: rows.map(({ name, series }) => ({ id: name, name, maker: null, value: 0, series })),
  }
}

function boardOf(source: UsageSourceName, steps: Array<number>) {
  return fc.subarray(steps, { minLength: 1 }).chain((own) =>
    fc.subarray(NAMES, { minLength: 1 }).chain((names) =>
      fc
        .array(fc.array(share, { minLength: own.length, maxLength: own.length }), {
          minLength: names.length,
          maxLength: names.length,
        })
        .map((series) =>
          tokenBoard(
            source,
            own.map((step) => date(step * 2)),
            names.map((name, index) => ({ name, series: series[index] })),
          ),
        ),
    ),
  )
}

/** Two sources' token-share boards over overlapping days, with gaps and models in one or both. */
const twoBoards = fc
  .integer({ min: 1, max: 24 })
  .map((length) => Array.from({ length }, (_, step) => step))
  .chain((steps) => fc.tuple(boardOf("openRouter", steps), boardOf("vercel", steps)))

function combined(boards: ReadonlyArray<UsageBoard>) {
  const board = buildView({ sources: [], boards: [...boards] }, NO_CATALOG).boards.find(
    (each) => each.source === "all",
  )
  expect(board).toBeDefined()
  return board!
}

/** The board's series for the model, on the combined board's days. */
function sharesOn(board: UsageBoard, name: string, days: ReadonlyArray<string>) {
  const row = board.rows.find((each) => each.name === name)
  return days.map((day) => {
    const index = board.days.indexOf(day)
    return index === -1 ? null : (row?.series?.[index] ?? null)
  })
}

function valuesByName(board: RankedBoard) {
  return Object.fromEntries(board.rows.map((row) => [row.name, row.value]))
}

function published(board: UsageBoard, day: string) {
  const index = board.days.indexOf(day)
  return index !== -1 && board.rows.some((row) => row.series?.[index] != null)
}

describe("the combined board", () => {
  it.prop([twoBoards])("keeps every share between 0 and 100", (boards) => {
    for (const row of combined(boards).rows) {
      for (const value of [row.value, ...(row.series ?? [])]) {
        if (value == null) continue
        expect(value).toBeGreaterThanOrEqual(0)
        expect(value).toBeLessThanOrEqual(100 + 1e-9)
      }
    }
  })

  it.prop([twoBoards])("gives a model only one source counts that source's shares", (boards) => {
    const board = combined(boards)
    for (const row of board.rows) {
      const counted = Object.keys(row.bySource ?? {})
      if (counted.length !== 1) continue
      const source = boards.find((each) => each.source === counted[0])!

      expect(row.series).toEqual(sharesOn(source, row.name, board.days))
    }
  })

  it.prop([twoBoards])(
    "leaves a day empty when a source that counts the model published nothing",
    (boards) => {
      const board = combined(boards)
      for (const row of board.rows) {
        for (const name of Object.keys(row.bySource ?? {})) {
          const source = boards.find((each) => each.source === name)!
          board.days.forEach((day, index) => {
            if (!published(source, day)) expect(row.series?.[index]).toBeNull()
          })
        }
      }
    },
  )

  it.prop([twoBoards, fc.array(fc.nat(24), { maxLength: 6 })])(
    "never counts a day with no data",
    (boards, gaps) => {
      const padded = boards.map((board) => {
        const days = [...new Set([...board.days, ...gaps.map((step) => date(step * 2 + 1))])]
        const order = days.toSorted()
        return {
          ...board,
          days: order,
          rows: board.rows.map((row) => ({
            ...row,
            series: order.map((day) => {
              const index = board.days.indexOf(day)
              return index === -1 ? null : (row.series?.[index] ?? null)
            }),
          })),
        }
      })

      const before = valuesByName(combined(boards))
      const after = valuesByName(combined(padded))
      expect(Object.keys(after).toSorted()).toEqual(Object.keys(before).toSorted())
      for (const [name, value] of Object.entries(before)) expect(after[name]).toBeCloseTo(value, 9)
    },
  )

  it.prop([twoBoards])(
    "values each model at its mean over the board's last days with data",
    (boards) => {
      const board = combined(boards)
      const withData = board.days
        .map((_, index) => index)
        .filter((index) => board.rows.some((row) => row.series?.[index] != null))
      const recent = withData.slice(-USAGE_WINDOW_DAYS)

      for (const row of board.rows) {
        const shares = recent.flatMap((index) => row.series?.[index] ?? [])
        expect(shares.length).toBeGreaterThan(0)
        expect(row.value).toBeCloseTo(
          shares.reduce((sum, value) => sum + value, 0) / shares.length,
          9,
        )
      }
    },
  )

  it.prop([twoBoards])("ranks every board's rows by value", (boards) => {
    for (const board of buildView({ sources: [], boards }, NO_CATALOG).boards) {
      board.rows.forEach((row, index) => {
        expect(row.rank).toBe(index + 1)
        if (index > 0) expect(row.value).toBeLessThanOrEqual(board.rows[index - 1].value)
      })
    }
  })
})

describe("change", () => {
  it.prop([
    fc.integer({ min: 1, max: 40 }),
    fc.double({ min: 0.01, max: 100, noNaN: true }),
    fc.array(fc.nat(40)),
  ])(
    "holds a steady share at no change once two windows of data exist, and calls it new before",
    (length, value, gaps) => {
      const days = Array.from({ length: length + gaps.length }, (_, step) => date(step))
      const empty = new Set(gaps.map((gap) => gap % days.length))
      const series = days.map((_, index) => (empty.has(index) ? null : value))
      const board = tokenBoard("openRouter", days, [{ name: NAMES[0], series }])
      const withData = series.filter((point) => point != null).length

      const change = changeOf(board, board.rows[0])

      if (withData >= 2 * USAGE_WINDOW_DAYS) expect(change).toBeCloseTo(0, 9)
      else expect(change).toBe("new")
    },
  )
})
