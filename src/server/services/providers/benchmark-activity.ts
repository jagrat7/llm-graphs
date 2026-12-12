import type { BenchmarkActivity, MetricRow, MetricValues } from "./provider.types"

export function baseline(trackingSince: string): BenchmarkActivity {
  return { trackingSince, resultsChangedAt: null, modelsAddedAt: null, addedModels: [] }
}

/** Pricing-only rows and votes aren't evaluations. Full Duplex publishes its own score axis. */
export function hasResult(metrics: MetricValues) {
  return metrics.score != null || metrics.conversationalDynamics != null
}

function results(rows: Array<MetricRow>) {
  const models = new Set<string>()
  const runs = new Set<string>()
  for (const { sourceModelId, mode, level, harness, configuration, metrics } of rows) {
    if (!hasResult(metrics)) continue
    models.add(sourceModelId)
    runs.add(
      JSON.stringify([
        sourceModelId,
        mode,
        level,
        harness,
        configuration,
        metrics.score,
        metrics.conversationalDynamics,
        metrics.horizon80Hours,
        metrics.averageTaskScore,
      ]),
    )
  }
  return { models, runs }
}

export function compareResults(
  activity: BenchmarkActivity,
  before: Array<MetricRow>,
  after: Array<MetricRow>,
  at: string,
): BenchmarkActivity {
  const previous = results(before)
  const next = results(after)
  const addedModels = [...next.models].filter((model) => !previous.models.has(model)).toSorted()
  const changed =
    previous.runs.size !== next.runs.size || [...next.runs].some((run) => !previous.runs.has(run))
  return {
    trackingSince: activity.trackingSince,
    resultsChangedAt: changed ? at : activity.resultsChangedAt,
    modelsAddedAt: addedModels.length ? at : activity.modelsAddedAt,
    addedModels: addedModels.length ? addedModels : activity.addedModels,
  }
}
