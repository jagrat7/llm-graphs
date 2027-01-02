import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"

import { parseT3CodeFeed, T3CodeUsage } from "./t3-code"

const day = fc
  .integer({ min: 0, max: 3000 })
  .map((step) => new Date(Date.UTC(2026, 0, 1 + step)).toISOString().slice(0, 10))

const window = fc.tuple(day, day).map((days) => {
  const [from, to] = days.toSorted()
  return { from, to }
})

/** Made-up shares and counts; each count is a run of 7s no share or date can hold. */
const scores = fc.uniqueArray(
  fc.record({
    model: fc.stringMatching(/^zoo-[a-z]{1,8}-\d$/),
    share: fc.integer({ min: 0, max: 100 }),
  }),
  { minLength: 1, maxLength: 20, selector: (row) => row.model },
)

function feed(
  { from, to }: { from: string; to: string },
  rows: Array<{ model: string; share: number }>,
) {
  return {
    description: `Share of all turns (${from} to ${to}), across every harness.`,
    unit: "percent",
    updated: to,
    scores: rows.map(({ model, share }) => ({
      model,
      name: model.replaceAll("-", " "),
      effort: "max",
      score: share,
      note: `7777777 of 77777777 T3 Code turns, ${from} to ${to}`,
    })),
  }
}

it.prop([window, scores])(
  "publishes the feed's own shares over its own window, with no daily values",
  (dates, rows) => {
    const [board, ...others] = new T3CodeUsage().boards(parseT3CodeFeed(feed(dates, rows)))

    expect(others).toEqual([])
    expect(board).toMatchObject({ unit: "turnShare", cadence: null, days: [], window: dates })
    expect(board.rows.map(({ id, value }) => [id, value])).toEqual(
      rows.map(({ model, share }) => [model, share]),
    )
    expect(board.rows.some((row) => "series" in row || "tokens" in row)).toBe(false)
  },
)

it.prop([window, scores])("keeps no turn count, in the cache or on the board", (dates, rows) => {
  const payload = parseT3CodeFeed(feed(dates, rows))

  expect(JSON.stringify([payload, new T3CodeUsage().boards(payload)])).not.toContain("7777777")
})

it.prop([window, scores, fc.constantFrom("no window", "backwards", "another unit", "no models")])(
  "refuses a feed it can't label truthfully, so the last good copy stays",
  (dates, rows, fault) => {
    fc.pre(dates.from < dates.to)
    const broken = {
      "no window": { ...feed(dates, rows), description: "Share of all turns." },
      backwards: feed({ from: dates.to, to: dates.from }, rows),
      "another unit": { ...feed(dates, rows), unit: "count" },
      "no models": feed(dates, []),
    }[fault]

    expect(() => parseT3CodeFeed(broken)).toThrow()
  },
)
