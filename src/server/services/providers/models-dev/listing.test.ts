import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import { ModelsDevListingProvider, parseModelsDevListing } from "./listing"

const provider = new ModelsDevListingProvider()

const LABS = ["openai", "anthropic", "google", "meta", "xai"] as const
const slug = fc.stringMatching(/^[a-z0-9][a-z0-9.-]{0,8}$/)
const reseller = slug.filter((host) => !(LABS as ReadonlyArray<string>).includes(host))

const catalog = fc.uniqueArray(
  fc.record({
    lab: fc.constantFrom(...LABS),
    model: slug,
    context: fc.option(fc.nat(2_000_000), { nil: undefined }),
  }),
  { minLength: 1, maxLength: 6, selector: ({ lab, model }) => `${lab}/${model}` },
)

const price = fc.oneof(
  fc.double({ min: 0, max: 100, noNaN: true }),
  fc.constantFrom(0, -1, Infinity, NaN),
)
const listing = fc.oneof(
  fc.record({ cost: fc.record({ input: price, output: price }, { requiredKeys: [] }) }),
  fc.constant({}),
)

function models(entries: Array<{ lab: string; model: string; context?: number }>) {
  return Object.fromEntries(
    entries.map(({ lab, model, context }) => [
      `${lab}/${model}`,
      { id: `${lab}/${model}`, name: model, limit: context == null ? undefined : { context } },
    ]),
  )
}

function labHosts(entries: Array<{ lab: string; model: string }>, listings: Array<unknown>) {
  const hosts: Record<string, { models: Record<string, unknown> }> = {}
  entries.forEach(({ lab, model }, index) => {
    hosts[lab] ??= { models: {} }
    hosts[lab].models[model] = listings[index]
  })
  return hosts
}

const valid = (value: number | undefined): value is number =>
  value != null && Number.isFinite(value) && value >= 0

/** A price both ways, at least one of them charged, or nothing. */
function labPrice({ cost }: { cost?: { input?: number; output?: number } }) {
  return cost && valid(cost.input) && valid(cost.output) && (cost.input > 0 || cost.output > 0)
    ? { input: cost.input, output: cost.output }
    : null
}

describe("ModelsDevListingProvider", () => {
  it.prop([catalog, fc.array(listing, { minLength: 6, maxLength: 6 })])(
    "lists each catalog model once, priced only by a valid listing on its own lab's API",
    (entries, listings) => {
      const payload = parseModelsDevListing(models(entries), labHosts(entries, listings))

      expect(payload.dropped).toEqual([])
      expect(payload.rows).toEqual(
        entries.map(({ lab, model, context }, index) => ({
          id: `${lab}/${model}`,
          contextTokens: context || null,
          prices: labPrice(listings[index]),
        })),
      )
      expect(provider.toMetricRows(payload)).toEqual(
        payload.rows.map((row) =>
          expect.objectContaining({
            sourceModelId: row.id,
            rawId: row.id,
            mode: "unknown",
            level: "unknown",
            metadata: null,
            metrics: {
              inputPricePerMTokens: row.prices?.input ?? null,
              outputPricePerMTokens: row.prices?.output ?? null,
              contextTokens: row.contextTokens,
            },
          }),
        ),
      )
    },
  )

  it.prop([
    catalog,
    fc.array(listing, { minLength: 6, maxLength: 6 }),
    fc.uniqueArray(reseller, { maxLength: 3 }),
    fc.array(listing, { minLength: 6, maxLength: 6 }),
    fc.dictionary(reseller, fc.jsonValue()),
  ])(
    "ignores resellers' prices and hosts that don't parse",
    (entries, labListings, resellers, listings, unparsed) => {
      const labs = labHosts(entries, labListings)
      const resold = Object.fromEntries(
        resellers.map((host) => [
          host,
          { models: Object.fromEntries(entries.map(({ model }, i) => [model, listings[i]])) },
        ]),
      )
      const alone = parseModelsDevListing(models(entries), labs)
      const crowded = parseModelsDevListing(models(entries), { ...unparsed, ...resold, ...labs })

      expect(crowded).toEqual(alone)
    },
  )
})
