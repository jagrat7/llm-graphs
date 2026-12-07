import { fc, it } from "@fast-check/vitest"
import { afterEach, describe, expect, vi } from "vitest"
import { stringify } from "yaml"
import fixture from "../../model-aggregator/fixtures/metr.json"
import { METRProvider, metrModelId } from "./metr"

afterEach(() => vi.unstubAllGlobals())

const minutes = fc.double({ min: 0, max: 2_000, noNaN: true })
const horizon = fc.record({ estimate: minutes, ci_low: minutes, ci_high: minutes })

/** A horizon is shown only under the 16-hour ceiling and inside its own interval. */
function measuredHours(point: { estimate: number; ci_low: number; ci_high: number } | null) {
  return point != null &&
    point.estimate <= 16 * 60 &&
    point.ci_low <= point.estimate &&
    point.ci_high >= point.estimate
    ? point.estimate / 60
    : null
}

const idWord = fc.oneof(
  fc.constantFrom("gpt", "o1", "codex", "max", "preview", "turbo", "4o", "2025", "08"),
  fc.stringMatching(/^[a-z0-9]{1,6}$/).filter((word) => word !== "claude"),
)

describe("METR Time Horizon", () => {
  it.prop([fc.constantFrom(...fixture.payload.rows), horizon, fc.option(horizon)])(
    "shows a horizon only below 16 hours and inside its own interval",
    (row, p50, p80) => {
      const metrics = new METRProvider().readMetrics({ ...row, p50, p80 })

      expect(metrics.score).toBe(measuredHours(p50))
      expect(metrics.horizon80Hours).toBe(measuredHours(p80))
      expect(metrics.averageTaskScore).toBe(
        row.average_score == null ? null : row.average_score * 100,
      )
    },
  )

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

  it.prop([
    fc.array(idWord, { minLength: 1, maxLength: 5 }),
    fc.boolean(),
    fc.option(fc.constantFrom("sonnet", "opus", "haiku")),
    fc.constantFrom(["3"], ["3", "5"], ["4", "1"]),
  ])(
    "drops only the harness marker, puts Claude's family before its version, and is stable",
    (words, inspected, family, version) => {
      const parts = family ? ["claude", ...version, family, ...words] : words
      const id = metrModelId(`${parts.join("_")}${inspected ? "_inspect" : ""}`)

      expect(id).not.toContain("_")
      expect(metrModelId(id)).toBe(id)
      if (family) expect(id).toBe(["claude", family, ...version, ...words].join("-"))
      else if (!/^gpt-4-1106$/.test(parts.join("-"))) expect(id).toBe(parts.join("-"))
    },
  )
})
