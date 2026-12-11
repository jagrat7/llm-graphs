import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import { DAY_MS } from "#/packages/contracts"

import { openRouterBoard, type OpenRouterRanking } from "./open-router"

const START = Date.UTC(2026, 9, 5)
const SLUGS = ["a/alpha-20260101", "b/beta-20260201", "c/gamma-20260301", "d/delta-20260401"]
const NO_NAMES = {}

function dateAt(day: number) {
  return new Date(START + day * DAY_MS).toISOString().slice(0, 10)
}

const tokens = fc.integer({ min: 1, max: 1_000_000_000 })
const variant = fc.constantFrom("", ":free", ":nitro")

/** A day's top models (some under a variant) and `other`, as OpenRouter's rows read. */
const dayRows = fc.record({
  models: fc.uniqueArray(fc.tuple(fc.constantFrom(...SLUGS), variant, tokens), {
    selector: ([slug, suffix]) => slug + suffix,
    maxLength: SLUGS.length * 2,
  }),
  other: tokens,
})

const daily = fc
  .array(dayRows, { minLength: 1, maxLength: 70 })
  .map((perDay): OpenRouterRanking => {
    const rows = perDay.flatMap(({ models, other }, day) => [
      { date: dateAt(day), slug: "other", tokens: other },
      ...models.map(([slug, suffix, count]) => ({
        date: dateAt(day),
        slug: slug + suffix,
        tokens: count,
      })),
    ])
    return {
      asOf: `${dateAt(perDay.length)}T01:00:00.000Z`,
      endDate: dateAt(perDay.length - 1),
      rows,
    }
  })

const idOf = (slug: string) => slug.split(":")[0]

describe("openRouterBoard", () => {
  it.prop([daily])("keeps every share within 0 to 100 and each day's sum under 100", (ranking) => {
    const board = openRouterBoard(ranking, NO_NAMES, { cadence: "day", category: null })!
    board.days.forEach((_, day) => {
      const shares = board.rows.map((row) => row.series![day])
      for (const share of shares) expect(share == null || (share > 0 && share <= 100)).toBe(true)
      expect(shares.reduce<number>((sum, share) => sum + (share ?? 0), 0)).toBeLessThan(100)
    })
    for (const row of board.rows) {
      expect(row.value).toBeGreaterThan(0)
      expect(row.value).toBeLessThanOrEqual(100)
    }
    expect(board.rows.reduce((sum, row) => sum + row.value, 0)).toBeLessThan(100)
    expect(board.rows.map((row) => row.value)).toEqual(
      board.rows.map((row) => row.value).toSorted((left, right) => right - left),
    )
  })

  it.prop([daily])(
    "counts other in the day's total and merges variants into their model",
    (ranking) => {
      const board = openRouterBoard(ranking, NO_NAMES, { cadence: "day", category: null })!
      expect(new Set(board.rows.map((row) => row.id)).size).toBe(board.rows.length)
      board.days.forEach((date, day) => {
        const ofDay = ranking.rows.filter((row) => row.date === date)
        const total = ofDay.reduce((sum, row) => sum + row.tokens, 0)
        for (const row of board.rows) {
          expect(row.id).not.toContain(":")
          const own = ofDay
            .filter((entry) => idOf(entry.slug) === row.id)
            .reduce((sum, entry) => sum + entry.tokens, 0)
          expect(row.tokens![day]).toBe(own === 0 ? null : own)
          expect(row.series![day] ?? 0).toBeCloseTo((own / total) * 100, 6)
        }
      })
    },
  )

  it.prop([daily])("leaves null where a model is absent and values the last 7 days", (ranking) => {
    const board = openRouterBoard(ranking, NO_NAMES, { cadence: "day", category: null })!
    expect(board.days.length).toBeLessThanOrEqual(61)
    expect(board.days).toEqual(board.days.toSorted())
    for (const row of board.rows) {
      board.days.forEach((date, day) => {
        const present = ranking.rows.some(
          (entry) => entry.date === date && idOf(entry.slug) === row.id,
        )
        expect(row.series![day] == null).toBe(!present)
      })
    }
    expect(board.window.to).toBe(board.days.at(-1))
    expect(board.window.from).toBe(board.days.slice(-7)[0])
  })

  it.prop([fc.integer({ min: 0, max: 6 }), fc.integer({ min: 2, max: 20 }), tokens])(
    "drops the week still running and keeps at most 14 weeks",
    (running, weeks, count) => {
      const rows = Array.from({ length: weeks }, (_, week) => ({
        date: dateAt(week * 7),
        slug: SLUGS[0],
        tokens: count,
      }))
      const endDate = dateAt((weeks - 1) * 7 + running)
      const board = openRouterBoard({ asOf: `${endDate}T01:00:00.000Z`, endDate, rows }, NO_NAMES, {
        cadence: "week",
        category: "coding",
      })!
      const complete = running === 6 ? weeks : weeks - 1
      expect(board.days).toEqual(
        Array.from({ length: complete }, (_, week) => dateAt(week * 7)).slice(-14),
      )
      expect(board.cadence).toBe("week")
      expect(board.category).toBe("coding")
      expect(board.window.to).toBe(dateAt((complete - 1) * 7 + 6))
    },
  )
})
