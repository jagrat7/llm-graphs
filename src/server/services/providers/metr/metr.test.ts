import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"
import fixture from "../../model-aggregator/fixtures/metr.json"
import { METRProvider, metrModelId } from "./metr"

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
