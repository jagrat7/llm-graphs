import { describe, expect } from "vitest"
import { fc, it } from "@fast-check/vitest"

import { ProvidersService } from "#/server/services/providers"
import {
  formatMetric,
  isRatioMetric,
  METRIC_CONFIG,
  METRICS,
  metricAxisLabel,
  metricAxisTitle,
  metricPresentation,
  metricProviders,
  resolveSource,
} from "#/ui/lib/metrics"
import { isSource, sourceLabel } from "#/ui/lib/sources"

const info = ProvidersService.info()

const anyMetric = fc.constantFrom(...METRICS)
const provider = fc.constantFrom(...ProvidersService.names)
/** A `?source=` value as a URL may carry it: a real source, a removed one, or junk. */
const sourceParam = fc.option(
  fc.oneof(provider, fc.constantFrom("removed-provider", "toString", "__proto__"), fc.string()),
  { nil: undefined },
)
/** A metric with one of the sources that reports it, or none. */
const reported = anyMetric.chain((each) =>
  fc.tuple(fc.constant(each), fc.option(fc.constantFrom(...metricProviders(each, info)))),
)

describe("resolveSource", () => {
  it.prop([anyMetric, sourceParam, fc.option(provider)])(
    "always lands on a registered source, keeping a requested one that reports the metric",
    (chosen, source, scoreSource) => {
      const resolved = resolveSource(chosen, source, info, scoreSource)
      const offered = metricProviders(chosen, info)

      expect(isSource(resolved, info)).toBe(true)
      if (chosen === "cost" || chosen === "duration") {
        if (scoreSource != null)
          expect([scoreSource, info.sources[scoreSource].taskCostsFrom]).toContain(resolved)
        else
          expect(resolved).toBe(
            resolveSource(chosen === "cost" ? "duration" : "cost", source, info),
          )
        return
      }
      expect(offered).toContain(resolved)
      if (offered.some((each) => each === source)) expect(resolved).toBe(source)
    },
  )
})

describe("formatMetric", () => {
  it.prop([reported, fc.double({ min: -1e9, max: 1e9, noNaN: true })])(
    "writes any finite value as text, and a missing one as a dash",
    ([chosen, source], value) => {
      const text = formatMetric(value, chosen, source, info)

      expect(text).not.toMatch(/NaN|Infinity|undefined/)
      expect(text).not.toBe("")
      for (const missing of [null, NaN, Infinity, -Infinity])
        expect(formatMetric(missing, chosen, source, info)).toBe("—")
    },
  )

  it.prop([fc.double({ min: 0, max: 1e6, noNaN: true })])(
    "writes a duration as clock time to the second under an hour and to the minute above",
    (seconds) => {
      const text = formatMetric(seconds, "duration")
      const match = /^(?:(\d+)h)? ?(?:(\d+)m)? ?(?:(\d+)s)?$/.exec(text)
      const [hours, minutes, rest] = (match ?? []).slice(1).map((part) => Number(part ?? 0))
      const total = Math.round(seconds)

      expect(match).not.toBeNull()
      expect(minutes).toBeLessThan(60)
      expect(rest).toBeLessThan(60)
      expect(hours * 3600 + minutes * 60 + rest).toBe(total < 3600 ? total : total - (total % 60))
      if (total >= 3600) expect(rest).toBe(0)
    },
  )

  it("formats seconds as human-readable elapsed time", () => {
    expect(formatMetric(594.2, "duration")).toBe("9m 54s")
    expect(formatMetric(4320, "duration")).toBe("1h 12m")
  })
})

describe("axis captions", () => {
  it.prop([reported, fc.constantFrom("linear" as const, "log" as const)])(
    "start with the metric's name and keep one parenthesis, saying when the scale is log",
    ([chosen, source], scale) => {
      const caption = metricAxisLabel(chosen, source, info, scale)
      const { label } = metricPresentation(chosen, source, info)

      expect(caption.startsWith(label.replace(/\)$/, ""))).toBe(true)
      expect(caption.match(/\(/g)?.length ?? 0).toBeLessThanOrEqual(1)
      expect(caption.match(/\(/g)?.length ?? 0).toBe(caption.match(/\)/g)?.length ?? 0)
      expect(caption.endsWith("log scale)")).toBe(scale === "log")
      if (scale === "log")
        expect(caption.replace(/(, )?log scale\)$/, ")").replace(/ \(\)$/, "")).toBe(
          metricAxisLabel(chosen, source, info),
        )
    },
  )
})

describe("ratio metrics", () => {
  it.prop([reported])(
    "lets every ratio metric go log, whichever source reports it",
    ([chosen, source]) => {
      if (METRIC_CONFIG[chosen].ratio) expect(isRatioMetric(chosen, source, info)).toBe(true)
      if (metricPresentation(chosen, source, info).format === "percent")
        expect(isRatioMetric(chosen, source, info)).toBe(false)
    },
  )
})

describe("provider metadata", () => {
  it("binds task cost to the score benchmark, including a benchmark with no task cost", () => {
    expect(resolveSource("cost", "artificialAnalysis", info)).toBe("deepswe")
    expect(resolveSource("cost", undefined, info, "artificialAnalysis")).toBe("artificialAnalysis")
    expect(metricProviders("cost", info)).toContain("artificialAnalysis")
    expect(resolveSource("cost", undefined, info, "metr")).toBe("metr")
    expect(metricProviders("cost", info)).not.toContain("metr")
    expect(metricProviders("price", info)).toEqual(["artificialAnalysis"])
    expect(metricProviders("inputPrice", info)).toEqual(["artificialAnalysis", "modelsDevListing"])
    expect(metricProviders("context", info)).toEqual(["modelsDevListing"])
    expect(metricAxisTitle("cost", "deepswe", info)).toContain("$/task")
    expect(formatMetric(0.003, "price")).toBe("$0.003")
  })

  it("reads a ratings-only arena's cost and time from the board it names, never from itself", () => {
    for (const metric of ["cost", "duration"] as const) {
      expect(resolveSource(metric, undefined, info, "artificialAnalysisVideo")).toBe(
        "designArenaVideo",
      )
      expect(resolveSource(metric, undefined, info, "artificialAnalysisImage")).toBe("designArena")
      expect(resolveSource(metric, undefined, info, "designArenaVideo")).toBe("designArenaVideo")
    }
    expect(metricProviders("cost", info)).not.toContain("artificialAnalysisVideo")
  })

  it("resolves URL sources against the chosen metric after metadata loads", () => {
    expect(resolveSource("price", "artificialAnalysis", info)).toBe("artificialAnalysis")
    expect(resolveSource("score", "artificialAnalysis", info)).toBe("artificialAnalysis")
    expect(resolveSource("speed", "removed-provider", info)).toBe("artificialAnalysis")
    expect(resolveSource("duration", undefined, info)).toBe("deepswe")
    expect(resolveSource("cost", "toString", info)).toBe("deepswe")
    // A chart of cost against duration reads both from one benchmark, even when the
    // default score benchmark publishes only one of them.
    expect(resolveSource("cost", undefined, info)).toBe(resolveSource("duration", undefined, info))
    expect(isSource("toString", info)).toBe(false)
  })

  it("uses the response's names, default order, and notes", () => {
    const updated = {
      ...info,
      displayNames: { ...info.displayNames, artificialAnalysis: "Updated source name" },
      metricProviders: {
        ...info.metricProviders,
        score: info.metricProviders.score.toReversed(),
      },
      notes: { ...info.notes, artificialAnalysis: { costPerMTokens: "Updated calculation" } },
    }

    expect(sourceLabel("artificialAnalysis", updated)).toBe("Updated source name")
    expect(metricProviders("score", updated)).toEqual(info.metricProviders.score.toReversed())
    expect(resolveSource("score", undefined, updated)).toBe(info.metricProviders.score.at(-1))
    expect(metricAxisTitle("price", "artificialAnalysis", updated)).toBe(
      "Token price · $/M tokens (Updated calculation)",
    )
    expect(metricAxisTitle("speed", "artificialAnalysis", updated)).toBe("Output speed · tokens/s")
    expect(metricAxisTitle("price", null, updated)).toBe("Token price · $/M tokens")
  })
})

describe("axis captions", () => {
  it("pairs each metric with a compact unit", () => {
    expect(metricAxisLabel("price", "artificialAnalysis", info)).toBe("Token price ($/M)")
    expect(metricAxisLabel("cost", "deepswe", info)).toBe("Task cost ($/task)")
    expect(metricAxisLabel("speed", "artificialAnalysis", info)).toBe("Output speed (tok/s)")
    expect(metricAxisLabel("score", "automationBench", info)).toBe("Workflow completion (%)")
  })

  it("leaves the unit off a duration, whose ticks name their own", () => {
    expect(metricAxisLabel("duration", "deepswe", info)).toBe("Task duration")
  })

  it("drops a unit the name already says and shares an existing qualifier", () => {
    expect(metricAxisLabel("votes", "arena", info)).toBe("Vote count")
    expect(metricAxisLabel("context", "modelsDevListing", info)).toBe("Context length (tokens)")
    expect(metricAxisLabel("score", "metr", info)).toBe("Task horizon (50%, h)")
    expect(metricAxisLabel("horizon80", "metr", info)).toBe("Task horizon (80%, h)")
  })

  it("says when an axis is on a log scale", () => {
    expect(metricAxisLabel("price", "artificialAnalysis", info, "log")).toBe(
      "Token price ($/M, log scale)",
    )
    expect(metricAxisLabel("horizon80", "metr", info, "log")).toBe(
      "Task horizon (80%, h, log scale)",
    )
    expect(metricAxisLabel("duration", "deepswe", info, "log")).toBe("Task duration (log scale)")
    expect(metricAxisLabel("votes", "arena", info, "log")).toBe("Vote count (log scale)")
  })
})

describe("ratio metrics", () => {
  it("lets prices, costs and horizons go log but never percentages or ratings", () => {
    expect(isRatioMetric("price", "artificialAnalysis", info)).toBe(true)
    expect(isRatioMetric("horizon80", "metr", info)).toBe(true)
    // METR reports its score as a task horizon in hours.
    expect(isRatioMetric("score", "metr", info)).toBe(true)
    expect(isRatioMetric("score", "deepswe", info)).toBe(false)
    expect(isRatioMetric("score", "arena", info)).toBe(false)
    expect(isRatioMetric("taskScore", "metr", info)).toBe(false)
  })
})

describe("native benchmark units", () => {
  it("never calls an index, preference rating, or time horizon a percent pass rate", () => {
    expect(formatMetric(52.6, "score", "artificialAnalysis", info)).toBe("52.6")
    expect(formatMetric(1505.4, "score", "arena", info)).toBe("1,505.4")
    expect(formatMetric(5.7, "score", "metr", info)).toBe("5.7 h")
    expect(formatMetric(0.003, "score", "metr", info)).toBe("0.003 h")
    expect(formatMetric(82.1, "score", "deepswe", info)).toBe("82.1%")
    expect(formatMetric(2.25, "inputPrice", "artificialAnalysis", info)).toBe("$2.25")
    expect(formatMetric(1_000_000, "context", "modelsDevListing", info)).toBe("1M")
    expect(formatMetric(131_072, "context", "modelsDevListing", info)).toBe("131.1k")
    expect(formatMetric(12345, "votes", "arena", info)).toBe("12,345")
    expect(formatMetric(2.5, "horizon80", "metr", info)).toBe("2.5 h")
    expect(formatMetric(1.25, "horizon80", "metr", info)).toBe("1.25 h")
    expect(formatMetric(54.3, "taskScore", "metr", info)).toBe("54.3%")
    expect(resolveSource("price", undefined, info, "arena")).toBe("artificialAnalysis")
    expect(metricAxisTitle("score", "metr", info)).toContain("Task horizon (50%) · h")
  })
  it("ties task runtime to the selected benchmark just like task cost", () => {
    expect(resolveSource("duration", "deepswe", info, "arena")).toBe("arena")
    expect(metricProviders("duration", info)).not.toContain("arena")
  })
})
