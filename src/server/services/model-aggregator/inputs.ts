import { retiredBenchmarks } from "../providers/retired"
import { editionRows } from "../providers/editions"
import type { CachedPayload } from "../cache/cache"
import type { MetricSource, ModelsDevPayload, SourcePayload } from "../providers"
import type { AggregatorInputs, MetricSourceInput } from "./model-aggregator.types"

/** One metric source's cached copy, as rows ready to join. A missing copy adds nothing. */
export function metricSourceInput<TPayload extends SourcePayload<unknown>>(
  source: MetricSource<TPayload, unknown>,
  cached: CachedPayload<TPayload> | null,
): MetricSourceInput {
  return {
    name: source.name,
    activity: cached?.activity,
    fetchedAt: cached?.checkedAt ?? cached?.fetchedAt ?? null,
    version: cached?.fetchedAt ?? null,
    editions: cached?.payload.editions,
    rows: cached
      ? editionRows(
          source.toMetricRows(cached.payload),
          source.displayName,
          cached.payload.editions,
        )
      : [],
    dropped: cached?.payload.dropped ?? [],
  }
}

export function catalogInput(cached: CachedPayload<ModelsDevPayload> | null) {
  return {
    fetchedAt: cached?.checkedAt ?? cached?.fetchedAt ?? null,
    version: cached?.fetchedAt ?? null,
    payload: cached?.payload ?? null,
  }
}

/** The inputs' content stamps, which is all that can change the result between deploys. */
export function inputsVersion(inputs: AggregatorInputs) {
  return [
    ...inputs.metricSources.filter((input) => !retiredBenchmarks.includes(input.name)),
    inputs.catalog,
  ]
    .map((input) => input.version ?? "none")
    .join("|")
}
