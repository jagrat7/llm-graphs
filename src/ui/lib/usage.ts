import { queryOptions } from "@tanstack/react-query"

import type { CategoryKey } from "#/ui/lib/category-graphs"

import {
  api,
  type RankedBoard,
  type UsageChange,
  type UsageSourceName,
  type UsageUnit,
  type UsageView,
} from "#/server/api"
import { USAGE_WINDOW_DAYS } from "#/packages/contracts"

export const usageQuery = queryOptions({
  queryKey: ["usage"],
  queryFn: () => api.usage.view(),
  staleTime: 5 * 60 * 1000,
})

export const USAGE_MEASURES = ["api", "mentions"] as const

export type UsageMeasure = (typeof USAGE_MEASURES)[number]

export function isUsageMeasure(value: unknown): value is UsageMeasure {
  return USAGE_MEASURES.some((measure) => measure === value)
}

export type UsageSearch = {
  category?: CategoryKey
  measure?: UsageMeasure
  /** A source's name, or "all" for the combined board. */
  via?: string
  models?: Array<string>
}

/** One entry of the "via" menu: the combined board or a source, and its board here if it has one. */
export type ViaOption = { via: UsageSourceName | "all"; board: RankedBoard | null }

export type UsageChoice = {
  category: CategoryKey | null
  measure: UsageMeasure
  via: UsageSourceName | "all" | null
  /** Every API source, the combined board first, each with its board for the category. */
  options: Array<ViaOption>
  /** The mentions board, offered only without a category. */
  mentions: RankedBoard | null
  board: RankedBoard | null
}

/**
 * What the page shows for a search. A choice the data can't serve falls back: a category with
 * no usage board to every model, mentions under a category to API usage, and a source with no
 * board for the category to the first one that has one.
 */
export function chooseBoard(view: UsageView | null, search: UsageSearch): UsageChoice {
  const boards = view?.boards ?? []
  const apiBoards = (category: string | null) =>
    boards.filter((board) => board.kind === "api" && board.category === category)
  const category =
    search.category != null && apiBoards(search.category).length > 0 ? search.category : null
  const mentions =
    category == null
      ? (boards.find((board) => board.kind === "mentions" && board.category == null) ?? null)
      : null
  const here = apiBoards(category)
  const options: Array<ViaOption> = [
    { via: "all", board: here.find((board) => board.source === "all") ?? null },
    ...(view?.sources ?? []).flatMap((source) =>
      source.kind === "api"
        ? [{ via: source.name, board: here.find((board) => board.source === source.name) ?? null }]
        : [],
    ),
  ]
  const chosen =
    options.find((option) => option.via === (search.via ?? "all") && option.board) ??
    options.find((option) => option.board)
  const measure = search.measure === "mentions" && mentions ? "mentions" : "api"

  return {
    category,
    measure,
    via: chosen?.via ?? null,
    options,
    mentions,
    board: measure === "mentions" ? mentions : (chosen?.board ?? null),
  }
}

/** The categories with no API board, whose chips the page shows disabled. */
export function categoriesWithout(view: UsageView | null, keys: ReadonlyArray<CategoryKey>) {
  return keys.filter(
    (key) => !view?.boards.some((board) => board.kind === "api" && board.category === key),
  )
}

const COMPACT = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 })
const WHOLE = new Intl.NumberFormat("en-US")

/** A share to three significant figures; a count compact, as 18.9M. */
export function formatUsage(value: number, unit: UsageUnit) {
  if (unit === "downloads") return COMPACT.format(value)
  if (unit === "posts") return WHOLE.format(value)
  return `${value >= 10 ? value.toFixed(1) : value.toFixed(2)}%`
}

export function formatCount(value: number) {
  return COMPACT.format(value)
}

export function formatWhole(value: number) {
  return WHOLE.format(value)
}

/** A change as a whole percentage, its direction for its colour, or "new". */
export function formatChange(change: UsageChange) {
  if (change === "new") return { text: "new", direction: "new" as const }
  const percent = Math.round(change * 100)
  return {
    text: `${Math.abs(percent)}%`,
    direction: percent > 0 ? ("up" as const) : percent < 0 ? ("down" as const) : ("flat" as const),
  }
}

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" })

/** An ISO date as "Dec 10". */
export function formatDay(iso: string) {
  return DAY.format(new Date(`${iso.slice(0, 10)}T00:00:00Z`))
}

/** The column title over the bars: what the value counts, and over what. */
export function valueTitle(board: RankedBoard, displayName: (source: UsageSourceName) => string) {
  const over =
    board.cadence === "week"
      ? `week of ${formatDay(board.window.from)}`
      : board.cadence === "day"
        ? `last ${USAGE_WINDOW_DAYS} days`
        : `${formatDay(board.window.from)} – ${formatDay(board.window.to)}`
  const of = [board.source === "all" ? "API" : displayName(board.source), board.category]
    .filter((word) => word != null)
    .join(" ")
  const what = {
    tokenShare: `Share of ${of} tokens`,
    generationShare: `Share of ${of} generations`,
    downloads: "Downloads",
    posts: "Posts",
  }[board.unit]

  return `${what}, ${over}`
}

/** The column title over the changes. */
export function changeTitle(board: RankedBoard) {
  return board.cadence === "week" ? "Week on week" : `${USAGE_WINDOW_DAYS}-day change`
}
