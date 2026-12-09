import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import { ArtificialAnalysisProvider } from "./artificial-analysis"
import type { ArtificialAnalysisRow } from "./artificial-analysis.types"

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
