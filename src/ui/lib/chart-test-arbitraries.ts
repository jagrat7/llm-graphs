import { fc } from "@fast-check/vitest"

import type { Model } from "#/ui/lib/model-view"

import { METRIC_CONFIG, metricRecord, type Metric } from "#/ui/lib/metrics"

const CHART_COLOR = "oklch(0.62 0.15 339)"

/** Effort labels in their usual order, so a model's `effortOrder` is its index here. */
const EFFORTS = ["default", "minimal", "low", "medium", "high", "xhigh", "max"] as const

const MODEL_VENDORS: Record<string, string | null> = {
  alpha: "openai",
  beta: "openai",
  eta: "openai",
  gamma: "anthropic",
  delta: "anthropic",
  epsilon: "google",
  zeta: null,
}

const MODEL_NAMES = Object.keys(MODEL_VENDORS)

export function makeModel({
  model,
  effort = "default",
  effortOrder = 0,
  ...rest
}: Partial<Model> & { model: string }): Model {
  return {
    ...metricRecord<number | null>(() => null),
    model,
    displayName: model,
    vendor: model,
    releaseDate: null,
    chartColor: CHART_COLOR,
    logoUrl: null,
    mode: effort === "default" ? "unknown" : "on",
    level: effort === "default" ? "unknown" : effort,
    effort,
    effortOrder,
    sources: metricRecord<Model["sources"]["score"]>(() => null),
    ...rest,
  }
}

/** A positive metric value: often a small whole number, so ties and flat runs come up. */
const metricValue = fc.oneof(
  fc.integer({ min: 1, max: 6 }),
  fc.double({ min: 0.01, max: 1000, noNaN: true, noDefaultInfinity: true }),
)

type ModelsOptions = {
  minLength?: number
  maxLength?: number
  /** Let a metric be missing, as when a source has no measurement for a variant. */
  missing?: boolean
  /** Values a metric takes per model rather than per effort, as token price does. */
  perModel?: ReadonlyArray<Metric>
  value?: fc.Arbitrary<number>
  /** Harnesses a variant may run under, each its own run, as two agents on one benchmark are. */
  configurations?: ReadonlyArray<string>
}

/**
 * Effort variants of a handful of models, each id unique as in a real snapshot, with a
 * value for every metric given. Vendors repeat across models, and one model has none.
 */
export function modelsArb(
  metrics: ReadonlyArray<Metric>,
  {
    minLength = 0,
    maxLength = 16,
    missing = false,
    perModel = [],
    value: measurement = metricValue,
    configurations = [],
  }: ModelsOptions = {},
) {
  const value = missing ? fc.option(measurement, { freq: 6 }) : measurement
  const fixed = fc.record(
    Object.fromEntries(
      MODEL_NAMES.map((name) => [
        name,
        fc.array(measurement, { minLength: metrics.length, maxLength: metrics.length }),
      ]),
    ),
  )

  return fc
    .tuple(
      fc.uniqueArray(
        fc.record({
          model: fc.constantFrom(...MODEL_NAMES),
          effort: fc.constantFrom(...EFFORTS),
          configuration: fc.constantFrom(undefined, ...configurations),
          values: fc.array(value, { minLength: metrics.length, maxLength: metrics.length }),
        }),
        {
          minLength,
          maxLength,
          selector: ({ model, effort, configuration }) => `${model}/${effort}/${configuration}`,
        },
      ),
      fixed,
    )
    .map(([variants, perModelValues]) =>
      variants.map(({ model, effort, configuration, values }) =>
        makeModel({
          model,
          effort,
          ...(configuration ? { configuration } : {}),
          effortOrder: EFFORTS.indexOf(effort),
          vendor: MODEL_VENDORS[model],
          ...Object.fromEntries(
            metrics.map((metric, index) => [
              METRIC_CONFIG[metric].dataKey,
              perModel.includes(metric) ? perModelValues[model][index] : values[index],
            ]),
          ),
        }),
      ),
    )
}
