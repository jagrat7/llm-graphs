import type { MetricKey, ProviderName } from "../services/providers"
import type { ModelVariant } from "../services/model-aggregator/model-aggregator.types"

const HIGHER_IS_BETTER: ReadonlyArray<MetricKey> = ["score", "tokensPerSecond"]

export type Readings = Partial<Record<ProviderName, Partial<Record<MetricKey, number>>>>

/**
 * Each covered model's best reading on every board the snapshot holds, an edition under its own
 * id, so a section that opens on the served edition finds its scores.
 */
export function bestReadings(
  variants: Partial<Record<ProviderName, ReadonlyArray<ModelVariant>>>,
  covered: ReadonlySet<string>,
) {
  const best = new Map<string, Readings>()
  for (const source of Object.keys(variants).filter(
    (key): key is ProviderName => key in variants,
  )) {
    for (const row of variants[source] ?? []) {
      if (!covered.has(row.entryId) || row.refused) continue
      const readings = best.get(row.entryId) ?? {}
      const fromSource = (readings[source] ??= {})
      for (const metric of HIGHER_IS_BETTER) {
        const value = row.metrics[metric]
        if (value != null) fromSource[metric] = Math.max(value, fromSource[metric] ?? -Infinity)
      }
      best.set(row.entryId, readings)
    }
  }
  return best
}
