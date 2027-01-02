import type { VERCEL_TEXT_USAGE_UNITS } from "#/packages/contracts"

import type { SourceDefinition } from "../providers"

/** Every usage source the page knows how to credit and draw. */
export type UsageSourceName = "openRouter" | "vercel" | "t3Code" | "bluesky" | "hackerNews"

export type UsageKind = "api" | "mentions"

/** The Graphs page's category keys that usage can be split by; null on a board means every model. */
export type UsageCategory = "coding" | "image" | "video" | "text-to-speech" | "speech-to-text"

export type UsageUnit =
  | (typeof VERCEL_TEXT_USAGE_UNITS)[keyof typeof VERCEL_TEXT_USAGE_UNITS]
  | "generationShare"
  | "turnShare"
  | "posts"

export type UsageRow = {
  /** The source's own model id. */
  id: string
  /** As the source names it. */
  name: string
  /** The source's org, author or lab id, when it gives one. */
  maker: string | null
  /** Share in % over the board's window, or posts. */
  value: number
  /** Aligned with the board's `days`; null is no data that day or week. */
  series?: Array<number | null>
  /** Absolute tokens, aligned with `days`, when the source gives them. */
  tokens?: Array<number | null>
}

export type UsageBoard = {
  source: UsageSourceName | "all"
  kind: UsageKind
  category: UsageCategory | null
  unit: UsageUnit
  /** Null for a single total with no series. */
  cadence: "day" | "week" | null
  /** ISO dates of the series points, oldest first; empty without a series. */
  days: Array<string>
  /** What `value` covers. */
  window: { from: string; to: string }
  /** When the source says its data is from. */
  asOf: string
  /** Ranked, highest value first. */
  rows: Array<UsageRow>
}

export type UsageSource<TPayload> = SourceDefinition<TPayload> & {
  readonly name: UsageSourceName
  readonly displayName: string
  readonly href: string
  readonly kind: UsageKind
  /** OpenRouter's terms ask for a credit line wherever its numbers appear. */
  attribution?(asOf: string): string
  boards(payload: TPayload): Array<UsageBoard>
}

/** A source as the page credits it. */
export type UsageSourceInfo = {
  name: UsageSourceName
  displayName: string
  href: string
  kind: UsageKind
  /** The credit line the source asks for, as of its latest board; null when it asks for none. */
  attribution: string | null
}

/** What the sources published, before matching and ranking. */
export type UsageBoards = {
  sources: Array<UsageSourceInfo>
  boards: Array<UsageBoard>
}

/** The app's models, which rows are matched to. */
export type UsageCatalog = {
  entries: ReadonlyArray<{
    id: string
    name: string
    vendor: string | null
    hue: number | null
    shade?: number
  }>
  /** Vendor slug → logo SVG. */
  logos: Readonly<Record<string, string>>
}

/** Week on week or 7 days on the 7 before, as a fraction; "new" without enough history. */
export type UsageChange = number | "new"

export type RankedRow = {
  /** The app's model id when the row matched one, else an id made from the source's name. */
  model: string
  /** The app's name for a matched model, else the source's. */
  name: string
  /** The snapshot date or build the source's name ends with, such as "1017". */
  version: string | null
  /** The source's own model id; null on the combined board. */
  sourceId: string | null
  /** Place in the board, from 1. */
  rank: number
  value: number
  series?: Array<number | null>
  tokens?: Array<number | null>
  /** Null on a board without a series. */
  change: UsageChange | null
  /** On the combined board, each counting source's own value for the model. */
  bySource?: Partial<Record<UsageSourceName, number>>
}

export type RankedBoard = Omit<UsageBoard, "rows"> & {
  /** The sources the board's numbers come from: one, or the combined board's several. */
  sources: Array<UsageSourceName>
  rows: Array<RankedRow>
}

/** A model the picker offers: every model on any board, under its picker id. */
export type UsageModel = {
  id: string
  name: string
  vendor: string | null
  hue: number | null
  shade?: number
}

export type UsageView = {
  boards: Array<RankedBoard>
  models: Array<UsageModel>
  /** Vendor slug → logo SVG, for the models' vendors that have one. */
  logos: Record<string, string>
  sources: Array<UsageSourceInfo>
}

/** What tells one board from another. */
export type UsageBoardKey = Pick<RankedBoard, "source" | "kind" | "category">

/** Metrics for the same source and category travel with the default board. */
export type UsageBoardResponse = RankedBoard & { alternatives?: Array<RankedBoard> }

/** The view with its boards only named, so the page downloads the ones it shows. */
export type UsageIndex = Omit<UsageView, "boards"> & { boards: Array<UsageBoardKey> }
