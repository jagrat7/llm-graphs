import { retiredBenchmarks } from "../providers/retired"
import { editionId } from "../providers/editions"
import {
  BENCHMARK_REMOVAL_MS,
  BENCHMARK_OVERDUE_WINDOWS,
  BENCHMARK_REVIEW_MS,
} from "#/packages/contracts"
import { ProvidersService, type BenchmarkActivity } from "../providers"
import { baseline, hasResult } from "../providers/benchmark-activity"
import type { AggregatorInputs, ModelSnapshot } from "./model-aggregator.types"

function status(
  activity: BenchmarkActivity | null,
  checkedAt: string | null,
  refreshWindowMs: number,
  newestRelease: string | null,
  now: number,
) {
  if (!checkedAt || !activity) return "unavailable"
  if (now - Date.parse(checkedAt) > BENCHMARK_OVERDUE_WINDOWS * refreshWindowMs) return "overdue"

  const cutoff = now - BENCHMARK_REVIEW_MS
  if (Date.parse(activity.modelsAddedAt ?? activity.trackingSince) <= cutoff) {
    return activity.resultsChangedAt && Date.parse(activity.resultsChangedAt) > cutoff
      ? "no-new-models"
      : "inactive"
  }
  if (activity.modelsAddedAt) return "active"
  // A model's release is evidence about coverage, never the date the board added it.
  if (newestRelease && Date.parse(newestRelease) <= cutoff) return "old-coverage"
  return "observing"
}

function maintenanceAction(
  state: ReturnType<typeof status> | "retired",
  candidate: "watch" | "adapter" | undefined,
  since: string | undefined,
  now: number,
) {
  if (state === "retired") return "probe"
  if (state === "overdue" || state === "unavailable") return "repair"
  if (candidate === "adapter") return "upgrade"
  if (since && Date.parse(since) <= now - BENCHMARK_REMOVAL_MS) return "removal-review"
  if (state === "inactive" || state === "no-new-models" || state === "old-coverage")
    return "investigate"
  return candidate ? "observe" : null
}

export function benchmarkReport(inputs: AggregatorInputs, snapshot: ModelSnapshot, now: number) {
  const entries = new Map(snapshot.entries.map((entry) => [entry.id, entry]))
  const benchmarks = inputs.metricSources.flatMap((input) => {
    const source = ProvidersService.metricSources[input.name]
    if (!source.metrics.score && !source.metrics.conversationalDynamics) return []

    const editions = input.editions
    const key = editions
      ? editionId(input.name, editions.original, editions.current.version)
      : input.name
    const variants = snapshot.variants[key].filter((row) => hasResult(row.metrics))
    const models = new Set(variants.map((row) => row.entryId))
    const dated = [...models]
      .flatMap((id) => {
        const entry = entries.get(id)
        const date = entry?.releaseDate
        return date && Date.parse(date) <= now ? [{ id, name: entry.name, date }] : []
      })
      .toSorted((a, b) => b.date.localeCompare(a.date))
    const newest = dated[0] ?? null
    const publisherDates = variants.flatMap(({ measurements }) => {
      const date = measurements?.score?.updatedAt ?? measurements?.conversationalDynamics?.updatedAt
      return date && Date.parse(date) <= now ? [new Date(date).toISOString()] : []
    })
    const activity = input.activity ?? (input.version ? baseline(input.version) : null)
    // Sparse catalog matches (especially for media) cannot date the whole board.
    const coverage = dated.length > models.size / 2 ? newest.date : null
    const retired = retiredBenchmarks.includes(input.name)
    const state = retired
      ? "retired"
      : status(activity, input.fetchedAt, source.refreshWindowMs, coverage, now)
    const candidate = editions?.candidate
    const quietSince = activity?.modelsAddedAt ?? activity?.trackingSince
    const action = maintenanceAction(state, candidate?.reason, quietSince, now)
    return [
      {
        source: input.name,
        activeId: key,
        edition: editions?.current.version,
        action,
        candidate: candidate
          ? {
              version: candidate.version,
              models: candidate.models?.length ?? null,
              reason: candidate.reason,
            }
          : null,
        archived: editions?.archives.map((archive) => archive.version) ?? [],
        name: editions
          ? source.displayName.replace(editions.original, editions.current.version)
          : source.displayName,
        href: source.href,
        status: state,
        needsReview: action != null && action !== "observe" && action !== "probe",
        checkedAt: input.fetchedAt,
        publisherUpdatedAt: publisherDates.toSorted().at(-1) ?? null,
        activity,
        models: models.size,
        datedModels: dated.length,
        newestRelease: newest,
      },
    ]
  })
  const checks = {
    ...Object.fromEntries(inputs.metricSources.map((input) => [input.name, input.fetchedAt])),
    modelsDev: inputs.catalog.fetchedAt,
  }
  return { asOf: new Date(now).toISOString(), checks, benchmarks }
}
