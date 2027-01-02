import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"

import type { RankedBoard, UsageIndex, UsageSourceName } from "#/server/api"
import type { CategoryKey } from "#/ui/lib/category-graphs"

import { boardNote, chooseBoard, fitRows, OPENING_BOARD, valueTitle } from "#/ui/lib/usage"

const CATEGORIES = ["coding", "image", "video"] as const satisfies ReadonlyArray<CategoryKey>
const API_SOURCES = ["openRouter", "vercel"] as const satisfies ReadonlyArray<UsageSourceName>

/** Some API boards per category and source, so chips differ in what they have. */
const viewArbitrary = fc
  .subarray(
    [...CATEGORIES, null].flatMap((category) =>
      (["all", ...API_SOURCES] as const).map((source) => ({ source, category })),
    ),
  )
  .map(
    (cells): UsageIndex => ({
      boards: [
        ...cells.map(({ source, category }) => ({ source, kind: "api" as const, category })),
        { source: "bluesky", kind: "mentions", category: null },
      ],
      models: [],
      logos: {},
      sources: [
        ...API_SOURCES.map((name) => ({
          name,
          displayName: name,
          href: "",
          kind: "api" as const,
          attribution: null,
        })),
        { name: "bluesky", displayName: "Bluesky", href: "", kind: "mentions", attribution: null },
      ],
    }),
  )

it.prop([
  viewArbitrary,
  fc.uniqueArray(fc.constantFrom(...CATEGORIES)),
  fc.option(fc.constantFrom("all", ...API_SOURCES), { nil: undefined }),
])(
  "shows a board per open chip that has one, in pick order, from the chosen source where it can",
  (view, open, via) => {
    const choice = chooseBoard(view, { category: open, via })
    const withBoards = open.filter((category) =>
      view.boards.some((each) => each.kind === "api" && each.category === category),
    )

    expect(choice.categories).toEqual(withBoards)
    expect(choice.mentionsOffered).toBe(withBoards.length === 0)
    if (withBoards.length === 0) return
    expect(choice.boards.map((each) => each.category)).toEqual(withBoards)
    for (const shown of choice.boards) {
      const own = view.boards.filter((each) => each.category === shown.category)
      // The chosen source's board when the chip has it, else its combined one.
      if (own.some((each) => each.source === choice.via)) expect(shown.source).toBe(choice.via)
      else if (own.some((each) => each.source === "all")) expect(shown.source).toBe("all")
    }
  },
)

it.prop([viewArbitrary])(
  "with nothing chosen, it shows the opening board when there is one",
  (view) => {
    const offered = view.boards.some(
      (board) => board.source === "all" && board.kind === "api" && board.category == null,
    )
    fc.pre(offered)

    expect(chooseBoard(view, {}).boards).toEqual([OPENING_BOARD])
  },
)

const heightsArbitrary = fc.array(fc.integer({ min: 20, max: 200 }), {
  minLength: 1,
  maxLength: 40,
})

it.prop([heightsArbitrary, fc.integer({ min: 0, max: 3000 }), fc.nat({ max: 8 })])(
  "the cap holds as many whole rows of any height as the room takes, and no more",
  (heights, room, fewest) => {
    const { rows, height } = fitRows(heights, room, fewest)
    const tall = (index: number) => heights[index] ?? heights.at(-1)!
    const shown = Array.from({ length: rows }, (_, index) => tall(index))
    const whole = shown.reduce((sum, each) => sum + each, 0)

    expect(rows).toBeGreaterThanOrEqual(fewest)
    // The cut falls inside the next row, so every row counted is whole.
    expect(height).toBeGreaterThan(whole)
    expect(height).toBeLessThan(whole + tall(rows))
    if (rows > fewest) expect(height).toBeLessThanOrEqual(room)
    expect(fitRows(heights, room, rows + 1).height).toBeGreaterThan(room)
  },
)

it.prop([fc.integer({ min: 0, max: 1000 }), fc.integer({ min: 1, max: 90 })])(
  "a board of turns says turns, its dates and how many days they span",
  (start, length) => {
    const iso = (day: number) =>
      new Date(Date.UTC(2026, 0, 1 + start + day)).toISOString().slice(0, 10)
    const board: RankedBoard = {
      source: "t3Code",
      sources: ["t3Code"],
      kind: "api",
      category: null,
      unit: "turnShare",
      cadence: null,
      days: [],
      window: { from: iso(0), to: iso(length - 1) },
      asOf: iso(length),
      rows: [],
    }
    const title = valueTitle(board, () => "T3 Code")

    expect(title).toMatch(/^Share of T3 Code turns, [A-Z][a-z]{2} \d+ – [A-Z][a-z]{2} \d+$/)
    expect(boardNote(board)?.average).toBe(`${length}-day average`)
  },
)
