import type {
  MetricKey,
  ProviderName,
  ReasoningMode,
  ModelSnapshot,
  ProvidersInfo,
} from "#/server/api"

import { metricProviders, metricRecord } from "#/ui/lib/metrics"

type ModelEntry = ModelSnapshot["entries"][number]
type ModelVariant = ModelSnapshot["variants"][ProviderName][number]

/** One model at one reasoning mode and effort level, with the metrics the view asked for. */
export type Model = Record<MetricKey, number | null> & {
  /** The model entry id, which `?models=` stores. */
  model: string
  displayName: string
  vendor: string | null
  releaseDate: string | null
  /** The vendor's hue as a CSS colour; a neutral grey for an unknown vendor. */
  chartColor: string
  /** A `data:` URL of the vendor's logo, or null when it has none. */
  logoUrl: string | null
  mode: ReasoningMode
  level: string
  configuration?: string
  /** Published effort label; unreported reasoning settings are stated explicitly. */
  effort: string
  effortOrder: number
  /** Which source each metric value came from. */
  sources: Record<MetricKey, ProviderName | null>
  measurements?: ModelVariant["measurements"]
}

export type PickableModel = Pick<
  Model,
  "model" | "displayName" | "vendor" | "releaseDate" | "logoUrl" | "chartColor"
>

/** A metric the view reads, and the source it reads it from. */
export type MetricBinding = {
  metric: MetricKey
  source: ProviderName
  /** A variant is offered only when every required source lists it. Defaults to true. */
  required?: boolean
  scope?: "model"
}

/** How many models the chart opens on. */
export const DEFAULT_PICK_COUNT = 9
/** The most models one vendor contributes to the opening selection. */
export const DEFAULT_PICKS_PER_VENDOR = 3

export type PickLimits = { count: number; perVendor: number }

export const DEFAULT_PICK_LIMITS: PickLimits = {
  count: DEFAULT_PICK_COUNT,
  perVendor: DEFAULT_PICKS_PER_VENDOR,
}
/** A phone's chart is a few centimetres wide, so it opens on a few labs' best model each. */
export const PHONE_PICK_LIMITS: PickLimits = { count: 4, perVendor: 1 }

export function vendorColor({ hue, shade }: { hue: number | null; shade?: number }) {
  if (shade != null) return `oklch(var(--vendor-ink-${shade}) var(--vendor-tint-c) ${hue ?? 0})`
  return hue == null ? "var(--vendor-unknown)" : `oklch(var(--vendor-l) var(--vendor-c) ${hue})`
}

/** Vendor slugs whose brand casing a plain title-case can't recover. */
const VENDOR_LABELS: Record<string, string> = {
  ai2: "Ai2",
  ai21: "AI21 Labs",
  "allen-institute-for-ai": "Allen Institute for AI",
  "arcee-ai": "Arcee AI",
  bytedance: "ByteDance",
  "bytedance-seed": "ByteDance Seed",
  deepseek: "DeepSeek",
  "glam-ai": "Glam.ai",
  heygen: "HeyGen",
  ibm: "IBM",
  inclusionai: "inclusionAI",
  "lg-ai-research": "LG AI Research",
  "liquid-ai": "Liquid AI",
  "luma-ai": "Luma AI",
  minimax: "MiniMax",
  moonshotai: "Moonshot AI",
  nousresearch: "Nous Research",
  nvidia: "NVIDIA",
  openai: "OpenAI",
  "pruna-ai": "Pruna AI",
  rekaai: "Reka AI",
  "sber-ai": "Sber AI",
  servicenow: "ServiceNow",
  "sk-telecom": "SK Telecom",
  stepfun: "StepFun",
  thinkingmachines: "Thinking Machines",
  "tii-uae": "TII",
  xai: "xAI",
  zhipuai: "Zhipu AI",
}

/** The labs most comparisons start from, pinned ahead of the rest in this order. */
const PINNED_VENDORS = ["anthropic", "openai", "xai", "zhipuai", "moonshotai", "google"]

/** A vendor's place among the pinned labs; every other vendor ties after them. */
export function pinRank(vendor: string) {
  const index = PINNED_VENDORS.indexOf(vendor)
  return index === -1 ? PINNED_VENDORS.length : index
}

/** A vendor slug as people write the name: `"mistral"` → `"Mistral"`, `"xai"` → `"xAI"`. */
export function vendorLabel(slug: string) {
  return (
    VENDOR_LABELS[slug] ??
    slug
      .split("-")
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(" ")
  )
}

export function logoDataUrl(svg: string | undefined) {
  return svg ? `data:image/svg+xml,${encodeURIComponent(svg)}` : null
}

export function effortLabel(mode: ReasoningMode, level: string) {
  // A model with one setting, such as an image model, gets no effort tag.
  if (level === "default") return "default"
  if (level === "unknown") {
    return mode === "on" ? "effort unknown" : mode === "off" ? "non-reasoning" : "reasoning unknown"
  }

  // A thinking-token budget reads as one, "16K", rather than as a level word.
  const shown = /^\d+k$/.test(level) ? level.toUpperCase() : level

  return mode === "off" ? `${shown} non-reasoning` : shown
}

/** A variant's identity across sources: the same model, effort, harness, and configuration. */
function variantKey({ entryId, mode, level, harness, configuration }: ModelVariant) {
  return `${entryId}\u0000${mode}/${level}/${harness ?? ""}/${configuration ?? ""}`
}

function indexVariants(variants: ReadonlyArray<ModelVariant>, excludeRefused: boolean) {
  const index = new Map<string, ModelVariant>()

  for (const variant of variants) {
    if (excludeRefused && (variant.refused || variant.configurationKnown === false)) continue
    index.set(variantKey(variant), variant)
  }

  return index
}

/**
 * The variants a view can draw: those every required source lists at the same model, mode, and
 * level. There is no nearest-effort fallback. Optional sources only fill in values they have.
 */
export function offeredVariants(
  snapshot: ModelSnapshot,
  bindings: ReadonlyArray<MetricBinding>,
): Array<Model> {
  const required = [
    ...new Set(
      bindings
        .filter((binding) => binding.required !== false && binding.scope !== "model")
        .map((binding) => binding.source),
    ),
  ]
  if (required.length === 0 && bindings[0]) required.push(bindings[0].source)
  const [base, ...others] = required
  if (base == null) return []

  const joined = required.length > 1
  const indexes = new Map(
    [...new Set(bindings.map((binding) => binding.source))].map((source) => [
      source,
      indexVariants(snapshot.variants[source], joined || source !== base),
    ]),
  )
  const modelValues = new Map<string, number | null>()
  for (const binding of bindings.filter((candidate) => candidate.scope === "model")) {
    const groups = new Map<string, Set<number | null | undefined>>()
    for (const row of snapshot.variants[binding.source]) {
      if (row.refused) continue
      const values = groups.get(row.entryId) ?? new Set()
      values.add(row.metrics[binding.metric])
      groups.set(row.entryId, values)
    }
    for (const [id, values] of groups) {
      const value = values.size === 1 ? [...values][0] : null
      modelValues.set(`${binding.source}/${binding.metric}/${id}`, value ?? null)
    }
  }
  const entries = new Map(snapshot.entries.map((entry) => [entry.id, entry]))
  const logos = Object.fromEntries(
    Object.entries(snapshot.logos).map(([vendor, svg]) => [vendor, logoDataUrl(svg)]),
  )
  const models: Array<Model> = []

  for (const variant of snapshot.variants[base]) {
    if (joined && (variant.refused || variant.configurationKnown === false)) continue

    const key = variantKey(variant)
    if (others.some((source) => !indexes.get(source)?.has(key))) continue

    const entry = entries.get(variant.entryId)
    if (!entry) continue

    const model = toModel(entry, variant, base, bindings, indexes, logos, modelValues)
    if (
      bindings.some(
        (binding) =>
          binding.required !== false &&
          (model[binding.metric] == null || !Number.isFinite(model[binding.metric])),
      )
    )
      continue
    models.push(model)
  }

  return models
}

const emptyMetrics = metricRecord(() => null)

function toModel(
  entry: ModelEntry,
  variant: ModelVariant,
  base: ProviderName,
  bindings: ReadonlyArray<MetricBinding>,
  indexes: Map<ProviderName, Map<string, ModelVariant>>,
  logos: Record<string, string | null>,
  modelValues: Map<string, number | null>,
): Model {
  const values: Record<MetricKey, number | null> = { ...emptyMetrics }
  const sources: Record<MetricKey, ProviderName | null> = { ...emptyMetrics }
  const key = variantKey(variant)
  const measurements: NonNullable<ModelVariant["measurements"]> = {}

  for (const binding of bindings) {
    // Two unspecified configurations do not establish an exact pricing match.
    const measured =
      binding.scope === "model" && binding.source !== base && variant.configurationKnown === false
        ? undefined
        : indexes.get(binding.source)?.get(key)
    let value = measured?.metrics[binding.metric]
    if (value == null && binding.scope === "model") {
      value = modelValues.get(`${binding.source}/${binding.metric}/${variant.entryId}`)
    }
    if (value == null || !Number.isFinite(value)) continue

    values[binding.metric] = value
    sources[binding.metric] = binding.source
    const measurement = measured?.measurements?.[binding.metric]
    if (measurement) measurements[binding.metric] = measurement
  }

  return {
    model: entry.id,
    displayName: entry.name,
    vendor: entry.vendor,
    releaseDate: entry.releaseDate,
    chartColor: vendorColor(entry),
    logoUrl: entry.vendor == null ? null : (logos[entry.vendor] ?? null),
    mode: variant.mode,
    level: variant.level,
    ...(variant.configuration ? { configuration: variant.configuration } : {}),
    effort: effortLabel(variant.mode, variant.level),
    effortOrder: variant.effortOrder,
    ...values,
    sources,
    ...(Object.keys(measurements).length ? { measurements } : {}),
  }
}

/** Each entry's best score in one source. */
function bestScores(snapshot: ModelSnapshot, source: ProviderName) {
  const best = new Map<string, number>()

  for (const variant of snapshot.variants[source]) {
    const score = variant.metrics.score
    if (score == null) continue
    best.set(variant.entryId, Math.max(score, best.get(variant.entryId) ?? -Infinity))
  }

  return best
}

/** Each entry's percentile in one source's full list: the share of entries scoring below it. */
function percentiles(scores: Map<string, number>) {
  const sorted = [...scores.values()].toSorted((left, right) => left - right)
  const result = new Map<string, number>()
  const firstRank = new Map<number, number>()
  sorted.forEach((score, index) => {
    if (!firstRank.has(score)) firstRank.set(score, index)
  })

  for (const [entryId, score] of scores) {
    const below = firstRank.get(score)!
    result.set(entryId, sorted.length > 1 ? below / (sorted.length - 1) : 1)
  }

  return result
}

const strengthCache = new WeakMap<ModelSnapshot, Map<string, Map<string, number>>>()

/**
 * How strong each entry is: its best score on the Score axis's source, or, with Score off the
 * chart, its average percentile across every score source that lists it.
 */
function strengths(snapshot: ModelSnapshot, scoreSource: ProviderName | null, info: ProvidersInfo) {
  // Snapshots are immutable; changing axes should reuse the same source rankings.
  const cached = strengthCache.get(snapshot) ?? new Map<string, Map<string, number>>()
  strengthCache.set(snapshot, cached)
  const key = scoreSource ?? `average:${metricProviders("score", info).join("|")}`
  const existing = cached.get(key)
  if (existing) return existing
  if (scoreSource != null) {
    const result = bestScores(snapshot, scoreSource)
    cached.set(key, result)
    return result
  }

  const totals = new Map<string, { sum: number; count: number }>()

  for (const source of metricProviders("score", info)) {
    for (const [entryId, percentile] of percentiles(bestScores(snapshot, source))) {
      const total = totals.get(entryId) ?? { sum: 0, count: 0 }
      totals.set(entryId, { sum: total.sum + percentile, count: total.count + 1 })
    }
  }

  const result = new Map([...totals].map(([entryId, { sum, count }]) => [entryId, sum / count]))
  cached.set(key, result)
  return result
}

type Candidate = { id: string; strength: number; releaseDate: string | null }

/** Stronger first; ties go to the newer release, then to the id. Undated sorts last. */
function compareCandidates(left: Candidate, right: Candidate) {
  return (
    right.strength - left.strength ||
    (right.releaseDate ?? "").localeCompare(left.releaseDate ?? "") ||
    left.id.localeCompare(right.id)
  )
}

/**
 * The models the chart opens on: the `pinned` models first, then the strongest models offered,
 * `count` in all, with no vendor taking more than `perVendor` of them. A model no score source
 * lists is never pre-selected, pinned or not.
 */
export function defaultPicks(
  snapshot: ModelSnapshot,
  offered: ReadonlyArray<Model>,
  scoreSource: ProviderName | null,
  info: ProvidersInfo,
  metrics: ReadonlyArray<MetricKey> = [],
  { count, perVendor: vendorCap }: PickLimits = DEFAULT_PICK_LIMITS,
  pinned: ReadonlyArray<string> = [],
) {
  const strength = strengths(snapshot, scoreSource, info)
  const candidates = new Map<string, Candidate & { vendor: string }>()

  for (const model of offered) {
    const value = strength.get(model.model)
    if (value == null || candidates.has(model.model)) continue
    // An unknown vendor counts as its own vendor.
    const vendor = model.vendor ?? `unknown:${model.model}`
    candidates.set(model.model, {
      id: model.model,
      strength: value,
      releaseDate: model.releaseDate,
      vendor,
    })
  }

  const perVendor = new Map<string, number>()
  const chosen = new Set<string>()
  const ranked = [...candidates.values()].toSorted(compareCandidates)
  const pinnedCandidates = pinned.flatMap((id) => candidates.get(id) ?? [])
  for (const candidate of [...pinnedCandidates, ...ranked]) {
    if (chosen.size === count) break
    const taken = perVendor.get(candidate.vendor) ?? 0
    if (chosen.has(candidate.id) || taken === vendorCap) continue
    perVendor.set(candidate.vendor, taken + 1)
    chosen.add(candidate.id)
  }
  const picks = ranked
    .filter((candidate) => chosen.has(candidate.id))
    .map((candidate) => candidate.id)
  // Widen only a degenerate default selection, within both limits; never jitter or alter
  // published measurements.
  const widened: string[] = []
  const spread = (ids: ReadonlyArray<string>, metric: MetricKey) =>
    new Set(offered.filter((model) => ids.includes(model.model)).map((model) => model[metric])).size
  for (const metric of metrics) {
    const values = new Set(
      offered.filter((model) => picks.includes(model.model)).map((model) => model[metric]),
    )
    if (values.size !== 1) continue
    // A full selection trades its weakest original, unpinned pick whose loss flattens no other axis.
    const dropped =
      picks.length === count
        ? picks.findLast(
            (id) =>
              !widened.includes(id) &&
              !pinned.includes(id) &&
              metrics.every(
                (other) =>
                  other === metric ||
                  spread(picks, other) === 1 ||
                  spread(
                    picks.filter((each) => each !== id),
                    other,
                  ) > 1,
              ),
          )
        : null
    if (dropped === undefined) continue
    const droppedVendor = dropped ? candidates.get(dropped)!.vendor : null
    const room = (vendor: string) =>
      (perVendor.get(vendor) ?? 0) - (vendor === droppedVendor ? 1 : 0) < vendorCap
    const different = offered
      .filter((model) => !values.has(model[metric]))
      .map((model) => candidates.get(model.model))
      .filter((candidate) => candidate != null && room(candidate.vendor))
      .toSorted((a, b) => compareCandidates(a!, b!))[0]
    if (!different) continue
    if (dropped) {
      picks.splice(picks.indexOf(dropped), 1)
      perVendor.set(droppedVendor!, perVendor.get(droppedVendor!)! - 1)
    }
    picks.push(different.id)
    perVendor.set(different.vendor, (perVendor.get(different.vendor) ?? 0) + 1)
    widened.push(different.id)
  }
  return picks
}
