import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"

import type { RankedBoard, UsageSourceName, UsageView } from "#/server/api"
import type { CategoryKey } from "#/ui/lib/category-graphs"

import { chooseBoard } from "#/ui/lib/usage"

const CATEGORIES = ["coding", "image", "video"] as const satisfies ReadonlyArray<CategoryKey>
const API_SOURCES = ["openRouter", "vercel"] as const satisfies ReadonlyArray<UsageSourceName>

function board(
  source: RankedBoard["source"],
  kind: RankedBoard["kind"],
  category: RankedBoard["category"],
): RankedBoard {
  return {
    source,
    kind,
    category,
    unit: kind === "api" ? "tokenShare" : "posts",
    cadence: null,
    days: [],
    window: { from: "2026-12-01", to: "2026-12-07" },
    asOf: "2026-12-07",
    sources: source === "all" ? [...API_SOURCES] : [source],
    rows: [],
  }
}

/** Some API boards per category and source, so chips differ in what they have. */
const viewArbitrary = fc
  .subarray(
    [...CATEGORIES, null].flatMap((category) =>
      (["all", ...API_SOURCES] as const).map((source) => ({ source, category })),
    ),
  )
  .map(
    (cells): UsageView => ({
      boards: [
        ...cells.map(({ source, category }) => board(source, "api", category)),
        board("bluesky", "mentions", null),
      ],
      models: [],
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
