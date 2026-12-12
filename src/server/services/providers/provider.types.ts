import type { UsageSourceName } from "../usage/usage.types"

/** The metric sources. models.dev is the catalog, not a metric source. */
export type ProviderName = import("./index").RegisteredProviderName
export type SourceName = ProviderName | "modelsDev"

/** What a source is for, which groups it in the sources dialog. */
export type SourceCategory =
  | "coding"
  | "agents"
  | "reasoning"
  | "preference"
  | "market"
  | "image"
  | "video"
  | "text-to-speech"
  | "speech-to-speech"
  | "speech-to-text"

export type BenchmarkActivity = {
  trackingSince: string
  resultsChangedAt: string | null
  modelsAddedAt: string | null
  addedModels: Array<string>
}

export type SourceDefinition<TPayload> = {
  readonly name: SourceName | "xPosts" | UsageSourceName
  readonly cacheKey: string
  readonly refreshWindowMs: number
  /** A fetch too slow for a request to wait on: with no copy yet, it runs after the response. */
  readonly fillsInBackground?: true
  fetchPayload(previous?: TPayload): Promise<TPayload>
  /** Edition-aware adapters need the previous accepted board while checking the publisher. */
  readonly tracksEditions?: true
  /** Reject semantically empty refreshes before replacing a last good snapshot. */
  validatePayload?(payload: TPayload, previous?: TPayload): void
  /** Compare accepted copies only, before the old payload is replaced. */
  trackActivity?(
    payload: TPayload,
    at: string,
    previous: { payload: TPayload; fetchedAt: string; activity?: BenchmarkActivity } | null,
  ): BenchmarkActivity | undefined
}

/** A source that publishes metrics, and says how each one is calculated from its rows. */
export type MetricSource<TPayload, TRow> = SourceDefinition<TPayload> & {
  readonly name: ProviderName
  readonly displayName: string
  readonly href: string
  readonly abbreviation: string
  /** Who built and runs the benchmark, credited wherever its numbers appear. */
  readonly publisher: string
  /** What the benchmark is for, which groups it with its peers. */
  readonly category: SourceCategory
  /** One sentence on what the benchmark measures, for the credit card. */
  readonly summary: string
  /** For a source with no task cost or duration of its own, the source its charts read them from. */
  readonly taskCostsFrom?: ProviderName
  readonly metrics: MetricReaders<TRow>
  readMetrics(row: TRow): MetricValues
  /** Splits each row's model id from its reasoning effort, for the aggregator to join. */
  toMetricRows(payload: TPayload): Array<MetricRow>
}

/** What the UI needs to know about the metric sources, as plain data it gets from a server function. */
export type ProvidersInfo = {
  displayNames: Record<ProviderName, string>
  sources: Record<
    ProviderName,
    {
      archived?: boolean
      retired?: boolean
      href: string
      abbreviation: string
      publisher: string
      category: SourceCategory
      summary: string
      /** Where its charts read task cost and duration, when it publishes neither. */
      taskCostsFrom?: ProviderName
    }
  >
  presentation: Record<ProviderName, Partial<Record<MetricKey, MetricPresentation>>>
  scopes: Record<ProviderName, Partial<Record<MetricKey, "model">>>
  /** The sources offering each metric. The first one is the default. */
  metricProviders: Record<MetricKey, Array<ProviderName>>
  /** The note each source shows beside a metric's axis title, e.g. "3:1 input/output blend". */
  notes: Record<ProviderName, Partial<Record<MetricKey, string>>>
}

/** A row that failed to parse. It is dropped, and kept here so the aggregator can report it. */
export type DroppedRow = {
  id: string | null
  reason: string
}

export type Edition = { version: string; dataset?: string }
export type EditionState = {
  original: string
  current: Edition
  archives: Array<{ version: string; rows: Array<MetricRow> }>
  candidate?: Edition & { models?: Array<string>; reason: "watch" | "adapter" }
}
export type EditionListing = {
  family: ProviderName
  original: string
  current: string
  previous: Array<string>
}

export type SourcePayload<TRow> = {
  editions?: EditionState
  rows: Array<TRow>
  dropped: Array<DroppedRow>
}

export const METRIC_KEYS = [
  "score",
  "costPerTask",
  "costPerMTokens",
  "tokensPerSecond",
  "durationSeconds",
  "inputPricePerMTokens",
  "outputPricePerMTokens",
  "contextTokens",
  "votes",
  "horizon80Hours",
  "averageTaskScore",
  "conversationalDynamics",
] as const

export type MetricKey = (typeof METRIC_KEYS)[number]

/** A row's metric values. A metric the source doesn't publish is absent; one it lacks is null. */
export type MetricValues = Partial<Record<MetricKey, number | null>>

/** Whether a variant thinks at all. `unknown` means the source doesn't say, not a default. */
export type ReasoningMode = "on" | "off" | "unknown"

/**
 * One metric-source row after its adapter has split effort off the model id. `level` is one of
 * `minimal`…`max`, `unknown`, or a new level word kept as the source spelled it (lowercased).
 */
export type MetricRow = {
  /** The model id with effort split off, as the source spells it. */
  sourceModelId: string
  /** The row's id exactly as the source gave it. */
  rawId: string
  mode: ReasoningMode
  level: string
  metrics: MetricValues
  measurements?: Partial<Record<MetricKey, MeasurementInfo>>
  /**
   * The evaluation setup every run of this source shares, such as its agent and split. Part
   * of the run's identity, so it never joins another harness's effort, but never displayed:
   * it says nothing about one run that the others don't.
   */
  harness?: string
  /**
   * What sets this run apart from the source's other runs of the model: a per-run agent, a
   * fallback policy, a budget beside an effort word. Shown beside the model's name, and
   * different configurations never share an effort curve.
   */
  configuration?: string
  configurationKnown?: false
  metadata: { name: string | null; creator: string | null; releaseDate: string | null } | null
  /** Set when the row's own labels contradict each other, which refuses its effort match. */
  effortConflict: string | null
}

export type MetricPresentation = {
  label: string
  unit: string
  format: "percent" | "number" | "hours" | "currency" | "integer" | "tokens"
}

export type MeasurementInfo = {
  label: string
  detail?: string
  updatedAt?: string
  interval?: { low: number; high: number }
}

export type MetricReader<TRow> = {
  presentation?: MetricPresentation
  /** Model-wide pricing may join efforts only when every published value agrees. */
  scope?: "model"
  describe?(this: void, row: TRow): MeasurementInfo
  read(row: TRow): number | null
  /** How the value is derived, shown beside the axis title when it isn't what the source states. */
  note?: string
}

/** The metrics a source publishes, and how each is read from one of its rows. */
export type MetricReaders<TRow> = Partial<Record<MetricKey, MetricReader<TRow>>>
