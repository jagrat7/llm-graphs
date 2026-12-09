import { fc, it } from "@fast-check/vitest"
import { afterEach, describe, expect, vi } from "vitest"

import { DeepSWEProvider } from "./deep-swe"

afterEach(() => vi.unstubAllGlobals())

describe("DeepSWEProvider", () => {
  it.prop([
    fc.array(
      fc.record({
        model: fc.string({ minLength: 1 }),
        reasoning_effort: fc.option(fc.string()),
        pass_rate: fc.double({ min: 0, max: 1, noNaN: true }),
        mean_duration_seconds: fc.option(fc.nat()),
        mean_input_tokens: fc.option(fc.nat()),
        mean_output_tokens: fc.option(fc.nat()),
        mean_cost_usd: fc.option(fc.nat()),
      }),
      { minLength: 1, maxLength: 5 },
    ),
    fc.dictionary(
      fc.string({ minLength: 1 }).filter((key) => !key.startsWith("mean_")),
      fc.jsonValue(),
    ),
  ])("keeps only the fields the aggregator reads", async (rows, extra) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({ rows: rows.map((measured) => ({ ...extra, ...measured })) }),
      ),
    )

    const payload = await new DeepSWEProvider().fetchPayload()

    expect(payload).toEqual({ rows, dropped: [] })
  })
})
