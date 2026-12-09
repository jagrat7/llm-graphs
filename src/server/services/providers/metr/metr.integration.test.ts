import { fc, it } from "@fast-check/vitest"
import { afterEach, describe, expect, vi } from "vitest"
import { stringify } from "yaml"

import { METRProvider } from "./metr"

afterEach(() => vi.unstubAllGlobals())

describe("METR Time Horizon", () => {
  it.prop([
    fc.array(fc.option(fc.stringMatching(/^[a-z_/]{1,12}$/)), { minLength: 1, maxLength: 4 }),
    fc.option(fc.string(), { nil: undefined }),
  ])(
    "reads unnamed scaffolds as unspecified, and refuses any other suite",
    async (scaffolds, otherSuite) => {
      const benchmark = otherSuite ?? "METR-Horizon-v1.1"
      vi.stubGlobal(
        "fetch",
        vi.fn(
          async () =>
            new Response(
              stringify({
                benchmark_name: benchmark,
                results: {
                  gpt_4: {
                    release_date: "2023-03-14",
                    scaffolds,
                    metrics: { p50_horizon_length: { estimate: 12, ci_low: 5, ci_high: 30 } },
                  },
                },
              }),
            ),
        ),
      )
      const fetching = new METRProvider().fetchPayload()

      if (benchmark !== "METR-Horizon-v1.1") {
        await expect(fetching).rejects.toThrow()
        return
      }
      const payload = await fetching
      expect(payload.dropped).toEqual([])
      expect(payload.rows[0].scaffolds).toEqual(
        scaffolds.map((scaffold) => scaffold ?? "unspecified scaffold"),
      )
    },
  )
})
