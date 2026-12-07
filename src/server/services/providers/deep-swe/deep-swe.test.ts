import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import { DeepSWEProvider } from "./deep-swe"

const measurement = fc.oneof(
  fc.constant(null),
  fc.double({ min: -2, max: 5_000 }),
  fc.constantFrom(0, -0, 1, Infinity, -Infinity, NaN),
)

const row = fc.record({
  model: fc.string({ minLength: 1 }),
  reasoning_effort: fc.option(fc.constantFrom("none", "low", "high", "xhigh", "max")),
  pass_rate: fc.oneof(fc.double({ min: -0.5, max: 1.5 }), fc.constantFrom(0, 1, Infinity, NaN)),
  mean_duration_seconds: measurement,
  mean_input_tokens: measurement,
  mean_output_tokens: measurement,
  mean_cost_usd: measurement,
})

const finite = (value: number | null) => value != null && Number.isFinite(value)

describe("DeepSWEProvider", () => {
  it.prop([row])(
    "reads each measurement on its own, keeping an invalid one unavailable",
    (measured) => {
      const metrics = new DeepSWEProvider().readMetrics(measured)

      expect(metrics.score).toBe(
        finite(measured.pass_rate) && measured.pass_rate >= 0 && measured.pass_rate <= 1
          ? measured.pass_rate * 100
          : null,
      )
      // The published task cost stands alone: token counts never feed into it.
      expect(metrics.costPerTask).toBe(
        finite(measured.mean_cost_usd) && measured.mean_cost_usd! >= 0
          ? measured.mean_cost_usd
          : null,
      )
      expect(metrics.durationSeconds).toBe(
        finite(measured.mean_duration_seconds) && measured.mean_duration_seconds! > 0
          ? measured.mean_duration_seconds
          : null,
      )
      expect(Object.keys(metrics).toSorted()).toEqual(["costPerTask", "durationSeconds", "score"])
    },
  )
})
