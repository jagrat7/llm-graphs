import type {
  BenchmarkActivity,
  EditionState,
  EditionListing,
  DroppedRow,
  MetricRow,
  MetricValues,
  ModelsDevPayload,
  ProviderName,
  ReasoningMode,
  SourceName,
} from "../providers"

/** Metric sources in metadata order: the first one listing a model names it. */
// Metadata order comes from the provider registry.

export type MetricSourceInput = {
  name: ProviderName
  activity?: BenchmarkActivity
  editions?: EditionState
  /** When the source last confirmed these rows, which is what readers see as the data's age. */
  fetchedAt: string | null
  /** Names the rows' content: it stays the same through refreshes that find nothing new. */
  version: string | null
  rows: Array<MetricRow>
  dropped: Array<DroppedRow>
}

export type AggregatorInputs = {
  metricSources: Array<MetricSourceInput>
  catalog: { fetchedAt: string | null; version: string | null; payload: ModelsDevPayload | null }
}

export type ModelEntry = {
  /** What `?models=` stores. models.dev's spelling when it has the model. */
  id: string
  name: string
  /** A slug, or null when no rule could name one. */
  vendor: string | null
  /** Chart hue in degrees, near its vendor's brand or hashed hue. Null for an unknown vendor. */
  hue: number | null
  /** For a black-and-white brand, which step of the theme's ink it draws in; its hue then tints it. */
  shade?: number
  releaseDate: string | null
}

export type ModelVariant = {
  entryId: string
  mode: ReasoningMode
  level: string
  /** Sorts a model's variants low effort to high. */
  effortOrder: number
  metrics: MetricValues
  measurements?: import("../providers").MetricRow["measurements"]
  harness?: string
  configuration?: string
  configurationKnown?: false
  /** The row's own labels contradict each other, so it never joins another source's row. */
  refused?: true
}

export type ModelSnapshot = {
  editions?: Array<EditionListing>
  entries: Array<ModelEntry>
  /** Vendor slug → lab logo SVG. A vendor with only models.dev's generic mark is absent. */
  logos: Record<string, string>
  variants: Record<ProviderName, Array<ModelVariant>>
  fetchedAt: Record<SourceName, string | null>
}

export type MetadataSource = "modelsDev" | ProviderName | "derived"

export type VendorRule =
  | "models.dev"
  | "creator vote"
  | "first-word vote"
  | "creator slug"
  | "id first word"
  | "unknown"

/** Where each part of an entry came from. Kept out of the snapshot; tests and the report read it. */
export type EntryProvenance = {
  id: string
  members: Array<{ source: SourceName; id: string }>
  metadataFrom: MetadataSource
  vendorRule: VendorRule
  creator: string | null
  /**
   * How the members were joined: one shared key, a dated/undated pair, or names that differ
   * only in where words break ("HappyHorse" and "Happy Horse").
   */
  joinedBy: "key" | "date" | "spacing"
}
