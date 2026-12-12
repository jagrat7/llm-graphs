import { describe, expect } from "vitest"
import { fc, it } from "@fast-check/vitest"

import type { MetricKey, ModelSnapshot } from "#/server/api"
import type { MetricBinding, Model } from "#/ui/lib/model-view"
import type { PickLimits } from "#/packages/contracts"

import { aggregateModels } from "#/server/services/model-aggregator/derive"
import { allFixtureInputs, fixtureInputs } from "#/server/services/model-aggregator/fixture-inputs"
import { ProvidersService } from "#/server/services/providers"
import { defaultPicks, offeredVariants } from "#/ui/lib/model-view"
import { makeModel } from "#/ui/lib/chart-test-arbitraries"
import { buildPlotData } from "#/ui/lib/comparison-plot-data"
import { METRIC_CONFIG, METRICS, metricProviders } from "#/ui/lib/metrics"
import { DEFAULT_PICK_LIMITS } from "#/packages/contracts"

const info = ProvidersService.info()
const { snapshot } = aggregateModels(fixtureInputs())

const COST_BY_SCORE: Array<MetricBinding> = [
  { metric: "costPerTask", source: "terminalBench" },
  { metric: "score", source: "terminalBench" },
]
const SPEED_BY_SCORE: Array<MetricBinding> = [
  { metric: "tokensPerSecond", source: "artificialAnalysis" },
  { metric: "score", source: "terminalBench" },
]

describe("offeredVariants", () => {
  // Regression: aacb7cb, two harnesses of one model collapsed into one variant.
  it("keeps each harness's measurements and effort curve separate", () => {
    const variant = snapshot.variants.terminalBench[0]
    const input = {
      ...snapshot,
      variants: {
        ...snapshot.variants,
        terminalBench: [
          { ...variant, configuration: "agent A", metrics: { score: 20, costPerTask: 1 } },
          { ...variant, configuration: "agent B", metrics: { score: 30, costPerTask: 2 } },
        ],
      },
    }
    const models = offeredVariants(input, COST_BY_SCORE)
    expect(models.map((model) => [model.configuration, model.score, model.costPerTask])).toEqual([
      ["agent A", 20, 1],
      ["agent B", 30, 2],
    ])
    const plot = buildPlotData(models, { x: "cost", y: "score" })
    expect(plot.pointById.size).toBe(2)
    expect(plot.series).toHaveLength(2)
    expect(offeredVariants(input, SPEED_BY_SCORE)).toEqual([])
  })

  // Regression: 8880777, a variant missing a required measurement was still offered.
  it("excludes missing required measurements but leaves optional measurements unavailable", () => {
    const variant = snapshot.variants.terminalBench[0]
    const missing = {
      ...snapshot,
      variants: {
        ...snapshot.variants,
        terminalBench: [{ ...variant, metrics: { ...variant.metrics, costPerTask: null } }],
      },
    }
    expect(offeredVariants(missing, COST_BY_SCORE)).toEqual([])
    expect(
      offeredVariants(missing, [
        { metric: "score", source: "terminalBench" },
        { metric: "costPerTask", source: "terminalBench", required: false },
      ]),
    ).toHaveLength(1)
  })

  // Regression: 8880777, an optional source lent a refused row's measurement to a variant.
  it("never lends a conflicting optional source's measurement to a benchmark result", () => {
    const variant = snapshot.variants.terminalBench[0]
    const conflicting = {
      ...snapshot,
      variants: {
        ...snapshot.variants,
        terminalBench: [variant],
        artificialAnalysis: [
          { ...variant, refused: true as const, metrics: { tokensPerSecond: 120 } },
        ],
      },
    }
    const [model] = offeredVariants(conflicting, [
      { metric: "score", source: "terminalBench" },
      { metric: "tokensPerSecond", source: "artificialAnalysis", required: false },
    ])
    expect(model?.tokensPerSecond).toBeNull()
    expect(model?.sources.tokensPerSecond).toBeNull()
  })
})

/**
 * Bindings a view could ask for: one source per metric, some optional, and some read per
 * model, as token price is, rather than per effort.
 */
const bindingsArb = fc
  .uniqueArray(
    fc.constantFrom(
      ...METRICS.map(
        (metric) => [METRIC_CONFIG[metric].dataKey, metricProviders(metric, info)] as const,
      ),
    ),
    { minLength: 1, maxLength: 3, selector: ([metric]) => metric },
  )
  .chain((metrics) =>
    fc.tuple(
      ...metrics.map(([metric, sources]) =>
        fc.record({
          metric: fc.constant(metric),
          source: fc.constantFrom(...sources),
          required: fc.boolean(),
          scope: fc.constantFrom(undefined, undefined, "model" as const),
        }),
      ),
    ),
  )

function sameVariant(row: Variant, model: Model) {
  return (
    row.entryId === model.model &&
    row.mode === model.mode &&
    row.level === model.level &&
    (row.configuration ?? undefined) === model.configuration
  )
}

type Variant = ModelSnapshot["variants"][keyof ModelSnapshot["variants"]][number]

const fullSnapshot = aggregateModels(allFixtureInputs()).snapshot
const rowIds = ProvidersService.names.flatMap((source) =>
  fullSnapshot.variants[source].map((_, index) => `${source}/${index}`),
)
const listingOf = (row: Variant) =>
  `${row.entryId}/${row.mode}/${row.level}/${row.harness ?? ""}/${row.configuration ?? ""}`
const listings = new Map<string, number>()
for (const source of ProvidersService.names)
  for (const listing of new Set(fullSnapshot.variants[source].map(listingOf)))
    listings.set(listing, (listings.get(listing) ?? 0) + 1)
/** Rows another source lists too, where a refusal decides whether the two join. */
const joinable = ProvidersService.names.flatMap((source) =>
  fullSnapshot.variants[source].flatMap((row, index) =>
    (listings.get(listingOf(row)) ?? 0) > 1 ? [`${source}/${index}`] : [],
  ),
)
/** Every row of one model in one source, so refusing them all leaves the model no vote. */
const listedModels = ProvidersService.names.flatMap((source) =>
  [...new Set(fullSnapshot.variants[source].map((row) => row.entryId))].map((entryId) => ({
    source,
    entryId,
  })),
)

/** Two sources that list some of the same variants, each read for a metric it reports. */
const reports = (source: string) =>
  METRICS.map((metric) => METRIC_CONFIG[metric].dataKey).filter((key) =>
    info.metricProviders[key].some((each) => each === source),
  )
const joinPairs = ProvidersService.names.flatMap((left) =>
  ProvidersService.names.flatMap((right) => {
    const shared = new Set(fullSnapshot.variants[right].map(listingOf))

    return left !== right && fullSnapshot.variants[left].some((row) => shared.has(listingOf(row)))
      ? reports(left).flatMap((first) =>
          reports(right)
            .filter((second) => second !== first)
            .map(
              (second): Array<MetricBinding> => [
                { metric: first, source: left },
                { metric: second, source: right },
              ],
            ),
        )
      : []
  }),
)

/** The full fixture snapshot with some rows refused, as rows whose own labels contradict. */
const refusing = fc
  .tuple(
    fc.uniqueArray(fc.constantFrom(...rowIds), { maxLength: 200 }),
    fc.uniqueArray(fc.constantFrom(...joinable), { maxLength: 40 }),
    fc.uniqueArray(fc.constantFrom(...listedModels), { maxLength: 40 }),
  )
  .map(([rows, joinRows, models]): ModelSnapshot => {
    const refused = new Set([...rows, ...joinRows])
    const silenced = new Set(models.map(({ source, entryId }) => `${source}/${entryId}`))

    return {
      ...fullSnapshot,
      variants: ProvidersService.record((source) =>
        fullSnapshot.variants[source].map((row, index) =>
          refused.has(`${source}/${index}`) || silenced.has(`${source}/${row.entryId}`)
            ? { ...row, refused: true as const }
            : row,
        ),
      ),
    }
  })

const variantKeyOf = (model: Model) =>
  `${model.model}/${model.mode}/${model.level}/${model.configuration ?? ""}`

function usable(row: Variant) {
  return !row.refused && row.configurationKnown !== false
}

function listedKey(variant: { entryId?: string; model?: string; mode: string; level: string }) {
  return `${variant.entryId ?? variant.model}/${variant.mode}/${variant.level}`
}

describe("offered variants of the full fixture snapshot", () => {
  it.prop([bindingsArb, refusing], { numRuns: 60 })(
    "offer only variants every required source lists, each value measured where it says",
    (bindings, generated) => {
      const models = offeredVariants(generated, bindings)
      const joins = new Set(
        bindings
          .filter((binding) => binding.required && binding.scope !== "model")
          .map((binding) => binding.source),
      )

      expect(new Set(models.map(variantKeyOf)).size).toBe(models.length)
      for (const model of models) {
        for (const binding of bindings) {
          const value = model[binding.metric]
          const rows = generated.variants[binding.source]
          const own = rows.filter((row) => sameVariant(row, model))

          if (binding.required) expect(Number.isFinite(value)).toBe(true)
          if (binding.scope !== "model" && joins.size > 1 && binding.required) {
            // Two sources only join on rows whose labels agree and name their configuration.
            expect(own.some((row) => !row.refused && row.configurationKnown !== false)).toBe(true)
          }
          if (value == null) continue
          expect(model.sources[binding.metric]).toBe(binding.source)
          const measured = own.some((row) => row.metrics[binding.metric] === value)
          // A per-model value with no row of its own is one every listing of the model agrees on.
          const listed = rows.filter((row) => row.entryId === model.model && !row.refused)
          const unanimous =
            listed.length > 0 && listed.every((row) => row.metrics[binding.metric] === value)

          expect(binding.scope === "model" ? measured || unanimous : measured).toBe(true)
        }
        const base = generated.variants[[...joins][0] ?? bindings[0].source]

        // The server's effort rank, never one the UI works out again.
        expect(
          base.some((row) => sameVariant(row, model) && row.effortOrder === model.effortOrder),
        ).toBe(true)
      }
    },
  )

  it.prop([fc.constantFrom(...joinPairs), refusing], { numRuns: 60 })(
    "joins two sources only on variants both list, with agreeing labels and both measurements",
    ([first, second], generated) => {
      const entries = new Set(generated.entries.map((entry) => entry.id))
      const partners = new Map(
        generated.variants[second.source].filter(usable).map((row) => [listingOf(row), row]),
      )
      const expected = generated.variants[first.source].filter((row) => {
        const partner = partners.get(listingOf(row))

        return (
          usable(row) &&
          entries.has(row.entryId) &&
          partner != null &&
          Number.isFinite(row.metrics[first.metric]) &&
          Number.isFinite(partner.metrics[second.metric])
        )
      })
      const offered = offeredVariants(generated, [first, second])

      expect(offered.map(listedKey).toSorted()).toEqual(expected.map(listedKey).toSorted())
    },
  )

  it.prop([bindingsArb, refusing], { numRuns: 60 })(
    "never narrows what the required sources offer by adding an optional one",
    (bindings, generated) => {
      const required = bindings.filter((binding) => binding.required)

      if (!required.some((binding) => binding.scope !== "model")) return
      expect(offeredVariants(generated, bindings).map(variantKeyOf)).toEqual(
        offeredVariants(generated, required).map(variantKeyOf),
      )
    },
  )

  it.prop([fc.constantFrom(...ProvidersService.names), bindingsArb, refusing], { numRuns: 60 })(
    "offers every listed variant of a one-source view that has its measurements",
    (source, drawn, generated) => {
      const bindings = drawn.map(({ metric, required }) => ({ metric, source, required }))
      const entries = new Set(generated.entries.map((entry) => entry.id))
      const complete = generated.variants[source].filter(
        (row) =>
          entries.has(row.entryId) &&
          bindings.every(
            (binding) => !binding.required || Number.isFinite(row.metrics[binding.metric]),
          ),
      )

      expect(offeredVariants(generated, bindings)).toHaveLength(complete.length)
    },
  )
})

const VENDORS = ["anthropic", "openai", "google", null] as const

/** A small catalogue scored by one benchmark, some entries unscored, and the models offered. */
const catalogue = fc
  .uniqueArray(
    fc.record({
      id: fc.constantFrom(...Array.from({ length: 16 }, (_, index) => `m${index}`)),
      vendor: fc.constantFrom(...VENDORS),
      score: fc.option(fc.integer({ min: 0, max: 12 }), { freq: 5 }),
      releaseDate: fc.option(fc.constantFrom("2025-01-01", "2025-06-01", "2026-01-01")),
      cost: fc.integer({ min: 1, max: 3 }),
    }),
    { minLength: 1, maxLength: 16, selector: (entry) => entry.id },
  )
  .map((rows) => {
    const generated: ModelSnapshot = {
      entries: rows.map(({ id, vendor, releaseDate }) => ({
        id,
        name: id,
        vendor,
        hue: null,
        releaseDate,
      })),
      logos: {},
      variants: {
        ...ProvidersService.record(() => []),
        terminalBench: rows.map(({ id, score }) => ({
          entryId: id,
          mode: "unknown" as const,
          level: "unknown",
          effortOrder: 0,
          metrics: { score },
        })),
      },
      fetchedAt: snapshot.fetchedAt,
    }
    const offered = rows.map(({ id, vendor, releaseDate, score, cost }) =>
      makeModel({ model: id, vendor, releaseDate, score, costPerTask: cost }),
    )

    return {
      snapshot: generated,
      offered,
      scores: new Map(rows.map(({ id, score }) => [id, score])),
    }
  })
const limits = fc.record({
  count: fc.integer({ min: 1, max: 9 }),
  perVendor: fc.integer({ min: 1, max: 3 }),
})

function vendorKey(offered: ReadonlyArray<{ model: string; vendor: string | null }>) {
  const vendors = new Map(
    offered.map((model) => [model.model, model.vendor ?? `unknown:${model.model}`]),
  )

  return (id: string) => vendors.get(id)!
}

function expectWithinLimits(
  picks: ReadonlyArray<string>,
  {
    offered,
    scores,
  }: {
    offered: ReadonlyArray<{ model: string; vendor: string | null }>
    scores: Map<string, number | null>
  },
  { count, perVendor }: PickLimits,
) {
  const vendorOf = vendorKey(offered)

  expect(new Set(picks).size).toBe(picks.length)
  expect(picks.length).toBeLessThanOrEqual(count)
  for (const id of picks) {
    expect(scores.get(id)).not.toBeNull()
    expect(picks.filter((other) => vendorOf(other) === vendorOf(id)).length).toBeLessThanOrEqual(
      perVendor,
    )
  }
}

describe("defaultPicks over generated catalogues", () => {
  it.prop([catalogue, limits, fc.constantFrom("terminalBench" as const, null)])(
    "opens on the strongest scored models, skipping one only when its vendor is full",
    (input, pickLimits, scoreSource) => {
      const { snapshot: generated, offered, scores } = input
      // With Score off the chart, strength is the average percentile, here terminalBench's alone.
      const picks = defaultPicks(generated, offered, scoreSource, info, [], pickLimits)
      const vendorOf = vendorKey(offered)
      const strength = (id: string) => scores.get(id)!
      const full = (id: string) =>
        picks.filter((other) => vendorOf(other) === vendorOf(id)).length === pickLimits.perVendor

      expectWithinLimits(picks, input, pickLimits)
      expect(picks.map(strength)).toEqual(
        picks.map(strength).toSorted((left, right) => right - left),
      )
      for (const { model } of offered) {
        if (picks.includes(model) || scores.get(model) == null) continue
        if (picks.length < pickLimits.count || strength(model) > strength(picks.at(-1)!))
          expect(full(model)).toBe(true)
      }
    },
  )

  it.prop([
    catalogue.chain((input) =>
      fc.tuple(
        fc.constant(input),
        fc.uniqueArray(fc.constantFrom(...input.offered.map((model) => model.model)), {
          maxLength: 3,
        }),
      ),
    ),
    limits,
  ])(
    "opens on every pinned model there is room for, and skips one not offered",
    ([input, pinned], pickLimits) => {
      const picks = defaultPicks(
        input.snapshot,
        input.offered,
        "terminalBench",
        info,
        [],
        pickLimits,
        pinned,
      )
      const vendorOf = vendorKey(input.offered)
      const scoredPins = pinned.filter((id) => input.scores.get(id) != null)
      const roomy =
        scoredPins.length <= pickLimits.count &&
        new Set(scoredPins.map(vendorOf)).size === scoredPins.length

      expectWithinLimits(picks, input, pickLimits)
      if (scoredPins.length > 0) expect(picks).toContain(scoredPins[0])
      if (roomy) expect(picks).toEqual(expect.arrayContaining(scoredPins))
      // A pin the axes don't offer is skipped quietly.
      expect(
        defaultPicks(input.snapshot, input.offered, "terminalBench", info, [], pickLimits, [
          "no-such-model",
          ...pinned,
        ]),
      ).toEqual(picks)
    },
  )

  it.prop([catalogue, limits, fc.subarray(["costPerTask", "score"] as Array<MetricKey>)])(
    "keeps its limits and pinned models while widening a flat axis",
    (input, pickLimits, metrics) => {
      const pinned = defaultPicks(
        input.snapshot,
        input.offered,
        "terminalBench",
        info,
        [],
        pickLimits,
      ).slice(0, 1)
      const picks = defaultPicks(
        input.snapshot,
        input.offered,
        "terminalBench",
        info,
        metrics,
        pickLimits,
        pinned,
      )

      expectWithinLimits(picks, input, pickLimits)
      expect(picks).toEqual(expect.arrayContaining(pinned))
    },
  )
})

describe("defaultPicks", () => {
  // Regression: 44c0aa4, widening a flat axis appended a pick past the count.
  it("widens a flat default axis by trading the weakest pick for a real measurement", () => {
    const offered = offeredVariants(snapshot, COST_BY_SCORE)
    const original = defaultPicks(snapshot, offered, "terminalBench", info)
    const kept = original.slice(0, -1)
    const vendorOf = new Map(offered.map((model) => [model.model, model.vendor]))
    const extra = offered.find(
      (model) =>
        !original.includes(model.model) &&
        kept.filter((id) => vendorOf.get(id) === model.vendor).length <
          DEFAULT_PICK_LIMITS.perVendor,
    )!
    const flat = offered.map((model) => ({
      ...model,
      costPerTask: model.model === extra.model ? 2 : 1,
    }))
    const picks = defaultPicks(snapshot, flat, "terminalBench", info, ["costPerTask", "score"])

    expect(picks).toEqual([...kept, extra.model])
    expect(
      new Set(flat.filter((model) => picks.includes(model.model)).map((model) => model.costPerTask))
        .size,
    ).toBe(2)
  })

  // Regression: 44c0aa4, widening took a pick from a vendor already at its cap.
  it("leaves a flat default axis alone when only a full vendor could widen it", () => {
    const offered = offeredVariants(snapshot, COST_BY_SCORE)
    const original = defaultPicks(snapshot, offered, "terminalBench", info)
    const vendorOf = new Map(offered.map((model) => [model.model, model.vendor]))
    const full = [...new Set(original.map((id) => vendorOf.get(id)))].find(
      (vendor) =>
        vendor !== vendorOf.get(original.at(-1)!) &&
        original.filter((id) => vendorOf.get(id) === vendor).length ===
          DEFAULT_PICK_LIMITS.perVendor,
    )
    const extra = offered.find((model) => !original.includes(model.model) && model.vendor === full)!
    const flat = offered.map((model) => ({
      ...model,
      costPerTask: model.model === extra.model ? 2 : 1,
    }))

    expect(defaultPicks(snapshot, flat, "terminalBench", info, ["costPerTask"])).toEqual(original)
  })

  // Regression: 21ac025, widening one flat axis flattened another.
  it("never flattens one axis while widening another", () => {
    const offered = offeredVariants(snapshot, COST_BY_SCORE)
    const original = defaultPicks(snapshot, offered, "terminalBench", info)
    const [varied, traded] = [original.at(-1)!, original.at(-2)!]
    const kept = original.filter((id) => id !== traded)
    const vendorOf = new Map(offered.map((model) => [model.model, model.vendor]))
    const extra = offered.find(
      (model) =>
        !original.includes(model.model) &&
        kept.filter((id) => vendorOf.get(id) === model.vendor).length <
          DEFAULT_PICK_LIMITS.perVendor,
    )!
    // Only the weakest pick varies on cost; only an unpicked model varies on score.
    const flat = offered.map((model) => ({
      ...model,
      costPerTask: model.model === varied ? 2 : 1,
      score: model.model === extra.model ? 2 : 1,
    }))
    const picks = defaultPicks(snapshot, flat, "terminalBench", info, ["costPerTask", "score"])

    expect(picks).toEqual([...kept, extra.model])
    for (const metric of ["costPerTask", "score"] as const) {
      expect(
        new Set(flat.filter((model) => picks.includes(model.model)).map((model) => model[metric]))
          .size,
      ).toBe(2)
    }
  })
})
