import { queryOptions } from "@tanstack/react-query"

import type { CategoryKey } from "#/ui/lib/category-graphs"

import {
  api,
  type RankedBoard,
  type UsageBoardKey,
  type UsageBoardResponse,
  type UsageChange,
  type UsageIndex,
  type UsageSourceName,
  type UsageUnit,
} from "#/server/api"
import {
  DAY_MS,
  USAGE_WINDOW_DAYS,
  VERCEL_TEXT_USAGE_UNITS,
  type VercelTextUsageMetric,
} from "#/packages/contracts"

export const usageQuery = queryOptions({
  queryKey: ["usage"],
  queryFn: () => api.usage.index(),
  staleTime: 5 * 60 * 1000,
})

export const usageBoardQuery = ({ source, kind, category }: UsageBoardKey) =>
  queryOptions({
    queryKey: ["usage", "board", kind, source, category],
    queryFn: () => api.usage.board({ data: { source, kind, category } }),
    staleTime: 5 * 60 * 1000,
  })

/** What the page shows with nothing chosen, so it can load alongside the index that names it. */
export const OPENING_BOARD: UsageBoardKey = { source: "all", kind: "api", category: null }

export const USAGE_MEASURES = ["api", "mentions"] as const

export type UsageMeasure = (typeof USAGE_MEASURES)[number]

export function isUsageMeasure(value: unknown): value is UsageMeasure {
  return USAGE_MEASURES.some((measure) => measure === value)
}

export type UsageSearch = {
  /** The open chips in the order they were picked; absent, every model's board. */
  category?: Array<CategoryKey>
  measure?: UsageMeasure
  /** A source's name, or "all" for the combined board. */
  via?: string
  metric?: VercelTextUsageMetric
  models?: Array<string>
}

export function isVercelTextBoard(board: UsageBoardKey) {
  return board.source === "vercel" && board.kind === "api" && board.category == null
}

export function usageMetricBoard(board: UsageBoardResponse, metric?: VercelTextUsageMetric) {
  if (metric == null || !isVercelTextBoard(board)) return board
  const unit = VERCEL_TEXT_USAGE_UNITS[metric]
  return board.alternatives?.find((variant) => variant.unit === unit) ?? board
}

/** One entry of the "via" menu: the combined board or a source, and its boards here. */
export type ViaOption = { via: UsageSourceName | "all"; boards: Array<UsageBoardKey> }

export type UsageChoice = {
  /** The open chips that have a usage board, in the order they were picked. */
  categories: Array<CategoryKey>
  measure: UsageMeasure
  via: UsageSourceName | "all" | null
  /** Every source of the measure, the combined board first, each with its boards here. */
  options: Array<ViaOption>
  /** Whether any site's mentions can be shown: they are, only without a category. */
  mentionsOffered: boolean
  /** One board per open chip, or the one for every model with none open. */
  boards: Array<UsageBoardKey>
}

/**
 * What the page shows for a search. A choice the data can't serve falls back: a category with
 * no usage board is dropped, mentions under a category to API usage, a source with no board
 * here to the first one that has one, and an open chip without the chosen source to its own
 * combined board or else its first.
 */
export function chooseBoard(view: UsageIndex | null, search: UsageSearch): UsageChoice {
  const boards = view?.boards ?? []
  const boardsOf = (measure: UsageMeasure, category: string | null) =>
    boards.filter((board) => board.kind === measure && board.category === category)
  const categories = (search.category ?? []).filter(
    (category) => boardsOf("api", category).length > 0,
  )
  const mentionsOffered = categories.length === 0 && boardsOf("mentions", null).length > 0
  const measure = search.measure === "mentions" && mentionsOffered ? "mentions" : "api"
  const here = (categories.length > 0 ? categories : [null]).map((category) =>
    boardsOf(measure, category),
  )
  const option = (via: UsageSourceName | "all"): ViaOption => ({
    via,
    boards: here.flatMap((each) => each.find((board) => board.source === via) ?? []),
  })
  const options: Array<ViaOption> = [
    option("all"),
    ...(view?.sources ?? []).flatMap((source) =>
      source.kind === measure ? [option(source.name)] : [],
    ),
  ]
  const chosen =
    options.find((each) => each.via === (search.via ?? "all") && each.boards.length > 0) ??
    options.find((each) => each.boards.length > 0)

  // A chip with no board from the chosen source keeps its own board rather than dropping out.
  const via = chosen?.via ?? null

  return {
    categories,
    measure,
    via,
    options,
    mentionsOffered,
    boards: here.flatMap(
      (each) =>
        each.find((board) => board.source === via) ??
        each.find((board) => board.source === "all") ??
        each.slice(0, 1),
    ),
  }
}

/** How much of the next row shows under the fade, so the cut reads as more to come. */
export const PEEK = 0.4

/**
 * How many whole rows, and the peek under them, fit in `room`, and their height together. Rows
 * may differ in height. Rows past the last one measured are taken to be as tall as it.
 */
export function fitRows(heights: ReadonlyArray<number>, room: number, fewest = 0) {
  const last = heights.at(-1) ?? 0
  if (last <= 0) return { rows: fewest, height: 0 }
  const heightOf = (index: number) => heights[index] ?? last
  let rows = 0
  let whole = 0
  while (rows < fewest || whole + heightOf(rows) + PEEK * heightOf(rows + 1) <= room) {
    whole += heightOf(rows)
    rows++
  }
  return { rows, height: whole + PEEK * heightOf(rows) }
}

/** The categories with no API board, whose chips the page shows disabled. */
export function categoriesWithout(view: UsageIndex | null, keys: ReadonlyArray<CategoryKey>) {
  return keys.filter(
    (key) => !view?.boards.some((board) => board.kind === "api" && board.category === key),
  )
}

const COMPACT = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 })
const WHOLE = new Intl.NumberFormat("en-US")

export function formatUsage(value: number, unit: UsageUnit) {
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
    requestShare: `Share of ${of} requests`,
    spendShare: `Share of ${of} spend`,
    generationShare: `Share of ${of} generations`,
    turnShare: `Share of ${of} turns`,
    posts: "Posts",
  }[board.unit]

  return isVercelTextBoard(board) ? what : `${what}, ${over}`
}

/** The lines above a board that credits its source: what it averages, and what that counts. */
export function boardNote(board: RankedBoard) {
  const { from, to } = board.window
  if (isVercelTextBoard(board)) {
    return {
      average: `Daily average · ${formatDay(from)} – ${formatDay(to)}`,
      counts: "Unlisted shares count as zero in the average.",
    }
  }
  if (board.unit === "turnShare") {
    return {
      average: `${(Date.parse(to) - Date.parse(from)) / DAY_MS + 1}-day average`,
      counts: "Counts every finished turn, including failed and interrupted ones.",
    }
  }
  return null
}

/** The column title over the changes. */
export function changeTitle(board: RankedBoard) {
  return board.cadence === "week" ? "Week on week" : `${USAGE_WINDOW_DAYS}-day change`
}
