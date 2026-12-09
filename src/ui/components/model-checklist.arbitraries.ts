import { fc } from "@fast-check/vitest"

import type { Model } from "#/ui/lib/model-view"

import { metricRecord } from "#/ui/lib/metrics"

/** Model fixtures and arbitraries for the model checklist's tests. */
export function makeModel(model: string, vendor: string | null, releaseDate: string | null): Model {
  return {
    ...metricRecord<number | null>(() => null),
    model,
    displayName: model,
    vendor,
    releaseDate,
    chartColor: "oklch(0.62 0.15 339)",
    logoUrl: null,
    mode: "unknown",
    level: "unknown",
    effort: "default",
    effortOrder: 0,
    sources: metricRecord<Model["sources"]["score"]>(() => null),
  }
}

export const PINNED = ["anthropic", "openai", "xai", "zhipuai", "moonshotai", "google"]
const VENDORS = [...PINNED, "deepseek", "mistral", "meta", "qwen", "cohere", "amazon"]

const releaseDate = fc.option(
  fc.constantFrom("2025-01-01", "2025-06-15", "2026-01-01", "2026-02-01", "2026-06-01"),
)

/** Models from a mix of pinned labs, other vendors and none, each with a distinct id. */
export const models = fc
  .array(fc.tuple(fc.option(fc.constantFrom(...VENDORS), { freq: 8 }), releaseDate), {
    maxLength: 30,
  })
  .map((rows) => rows.map(([vendor, date], index) => makeModel(`model-${index}`, vendor, date)))
