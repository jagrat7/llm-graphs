import { fc, it } from "@fast-check/vitest"
import { afterAll, afterEach, describe, expect, vi } from "vitest"

import { ArtificialAnalysisProvider } from "./artificial-analysis"
import type { ArtificialAnalysisRow } from "./artificial-analysis.types"

const originalFetch = globalThis.fetch

vi.hoisted(() => {
  vi.stubEnv("AA_API_KEY", "test-api-key")
})

afterAll(() => {
  vi.unstubAllEnvs()
})

afterEach(() => {
  globalThis.fetch = originalFetch
})

const provider = new ArtificialAnalysisProvider()

function measured(values: Partial<ArtificialAnalysisRow> = {}): ArtificialAnalysisRow {
  return {
    id: "test",
    name: "test",
    slug: "test",
    release_date: null,
    model_creator: null,
    price_1m_input_tokens: 1,
    price_1m_output_tokens: 5,
    median_output_tokens_per_second: 120,
    ...values,
  }
}

const price = fc.double({ min: 0, max: 1_000, noNaN: true })
const invalidPrice = fc.oneof(
  fc.constantFrom(null, -1, Infinity, -Infinity, NaN),
  fc.double({ max: -Number.MIN_VALUE, noNaN: true }),
)
const anyNumber = fc.oneof(
  fc.constant(null),
  fc.double(),
  fc.constantFrom(0, -0, Infinity, -Infinity, NaN),
)

function valid(value: number | null, positive: boolean) {
  return value != null && Number.isFinite(value) && (positive ? value > 0 : value >= 0)
    ? value
    : null
}

/** Pages of rows, as AA's API serves them, each row with fields the aggregator never reads. */
function page(data: Array<unknown>, hasMore: boolean, version?: string | number) {
  return Response.json({
    data,
    pagination: { has_more: hasMore },
    ...(version === undefined ? {} : { intelligence_index_version: version }),
  })
}

function serve(pages: Array<() => Response>) {
  const requested: Array<number> = []
  globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : input)
    const number = Number(url.searchParams.get("page"))
    requested.push(number)
    return pages[number - 1]()
  })
  return requested
}

const extras = fc.dictionary(fc.stringMatching(/^x_[a-z]{1,6}$/), fc.jsonValue(), { maxKeys: 3 })
const finiteValue = fc.option(
  // JSON carries -0 as 0.
  fc.double({ noNaN: true, noDefaultInfinity: true }).map((value) => (value === 0 ? 0 : value)),
  {
    nil: undefined,
  },
)

const rawRow = fc.record({
  id: fc.string({ minLength: 1 }),
  slug: fc.stringMatching(/^[a-z0-9]+(-[a-z0-9]+){0,3}$/),
  name: fc.oneof(fc.constantFrom(undefined, null, ""), fc.string({ minLength: 1 })),
  release_date: fc.option(fc.string(), { nil: undefined }),
  model_creator: fc.option(fc.record({ name: fc.string({ minLength: 1 }) }), { nil: undefined }),
  performance: fc.record({ median_output_tokens_per_second: finiteValue, extra: extras }),
  evaluations: fc.record({ artificial_analysis_intelligence_index: finiteValue }),
  artificial_analysis_intelligence_index_cost: fc.record({
    total_cost: finiteValue,
    cost_per_task: fc.record({ total_cost: finiteValue }),
  }),
  pricing: fc.record({
    price_1m_input_tokens: finiteValue,
    price_1m_output_tokens: finiteValue,
    extra: extras,
  }),
  extra: extras,
})

describe("ArtificialAnalysisProvider prices", () => {
  it.prop([price, price])(
    "shares a listed price across all three price axes, blending 3:1 input to output",
    (input, output) => {
      fc.pre(input > 0 || output > 0)
      const metrics = provider.readMetrics(
        measured({ price_1m_input_tokens: input, price_1m_output_tokens: output }),
      )

      expect(metrics.inputPricePerMTokens).toBe(input)
      expect(metrics.outputPricePerMTokens).toBe(output)
      expect(metrics.costPerMTokens).toBeCloseTo((3 * input + output) / 4)
      expect(metrics.costPerMTokens).toBeGreaterThanOrEqual(Math.min(input, output) - 1e-9)
      expect(metrics.costPerMTokens).toBeLessThanOrEqual(Math.max(input, output) + 1e-9)
    },
  )

  it.prop([
    fc.oneof(
      fc.tuple(invalidPrice, fc.oneof(price, invalidPrice)),
      fc.tuple(fc.oneof(price, invalidPrice), invalidPrice),
      fc.constant([0, 0] as const),
    ),
  ])(
    "prices none of the three axes when either price is unlisted or invalid",
    ([input, output]) => {
      expect(
        provider.readMetrics(
          measured({ price_1m_input_tokens: input, price_1m_output_tokens: output }),
        ),
      ).toMatchObject({
        costPerMTokens: null,
        inputPricePerMTokens: null,
        outputPricePerMTokens: null,
      })
    },
  )

  it.prop([anyNumber, anyNumber, anyNumber])(
    "reads the index, its task cost and output speed only where each is a valid number",
    (index, cost, speed) => {
      const metrics = provider.readMetrics(
        measured({
          intelligence_index: index,
          cost_per_task: cost,
          median_output_tokens_per_second: speed,
        }),
      )
      expect(metrics.score).toBe(valid(index, false))
      expect(metrics.costPerTask).toBe(valid(cost, false))
      // A model that streams no tokens has no speed to plot.
      expect(metrics.tokensPerSecond).toBe(valid(speed, true))
    },
  )
})

describe("ArtificialAnalysisProvider fetch", () => {
  it.prop(
    [
      fc.array(fc.tuple(rawRow, fc.boolean()), { minLength: 1, maxLength: 8 }),
      fc.option(fc.oneof(fc.constantFrom(4.3, "4.3"), fc.string({ minLength: 1 })), {
        nil: undefined,
      }),
    ],
    { numRuns: 50 },
  )(
    "reads every page in order, keeping only the fields the aggregator reads",
    async (rows, version) => {
      const pages: Array<Array<unknown>> = [[]]
      for (const [row, breakAfter] of rows) {
        pages.at(-1)!.push(row)
        if (breakAfter) pages.push([])
      }
      if (pages.at(-1)!.length === 0 && pages.length > 1) pages.pop()
      const requested = serve(
        pages.map((data, index) => () => page(data, index < pages.length - 1, version)),
      )

      const payload = await provider.fetchPayload()
      const sent = rows.map(([row]) => row)
      const indexVersion = version === undefined ? null : String(version)

      expect(requested).toEqual(pages.map((_, index) => index + 1))
      expect(payload.dropped).toEqual([])
      expect(payload.rows).toEqual(
        sent.map((row) => ({
          id: row.id,
          intelligence_index: row.evaluations.artificial_analysis_intelligence_index ?? null,
          cost_per_task:
            row.artificial_analysis_intelligence_index_cost.cost_per_task.total_cost ?? null,
          name: row.name || null,
          slug: row.slug,
          release_date: row.release_date ?? null,
          model_creator: row.model_creator ? { name: row.model_creator.name } : null,
          median_output_tokens_per_second: row.performance.median_output_tokens_per_second ?? null,
          price_1m_input_tokens: row.pricing.price_1m_input_tokens ?? null,
          price_1m_output_tokens: row.pricing.price_1m_output_tokens ?? null,
          index_version: indexVersion,
        })),
      )
      for (const row of provider.toMetricRows(payload)) {
        const label = row.measurements?.score?.label
        if (indexVersion == null) expect(label).toBe("AA Intelligence Index")
        else expect(label).toBe(`AA Intelligence Index v${indexVersion}`)
      }
    },
  )

  it.prop(
    [
      fc.array(fc.option(fc.constantFrom(4.2, 4.3, "4.3", "4.2"), { nil: undefined }), {
        minLength: 1,
        maxLength: 4,
      }),
    ],
    { numRuns: 50 },
  )("refuses pages from different index releases", async (versions) => {
    serve(
      versions.map(
        (version, index) => () =>
          page(
            [{ id: `id-${index}`, slug: `model-${index}` }],
            index < versions.length - 1,
            version,
          ),
      ),
    )
    const releases = new Set(versions.map((version) => (version == null ? null : String(version))))

    if (releases.size > 1) {
      await expect(provider.fetchPayload()).rejects.toThrow("version changed")
    } else {
      expect((await provider.fetchPayload()).rows).toHaveLength(versions.length)
    }
  })

  it.prop([fc.oneof(fc.constantFrom(1, 99, 100, 101), fc.integer({ min: 1, max: 120 }))], {
    numRuns: 20,
  })(
    "follows the pages to their end within 100, and refuses a source still paging after that",
    async (last) => {
      const requested = serve(
        Array.from(
          { length: last },
          (_, index) => () =>
            page([{ id: `id-${index}`, slug: `model-${index}` }], index < last - 1),
        ),
      )
      const read = Math.min(last, 100)

      if (last <= 100) expect((await provider.fetchPayload()).rows).toHaveLength(last)
      else await expect(provider.fetchPayload()).rejects.toThrow("more pages after 100")
      expect(requested).toEqual(Array.from({ length: read }, (_, index) => index + 1))
    },
  )

  it.prop([fc.array(fc.tuple(price, price, fc.option(price)), { minLength: 1, maxLength: 6 })])(
    "refuses a payload in which no row has an intelligence score",
    (prices) => {
      const rows = prices.map(([input, output, speed], index) =>
        measured({
          slug: `model-${index}`,
          intelligence_index: null,
          cost_per_task: 1,
          price_1m_input_tokens: input,
          price_1m_output_tokens: output,
          median_output_tokens_per_second: speed,
        }),
      )

      expect(() => provider.validatePayload({ rows, dropped: [] })).toThrow("score")
    },
  )
})
