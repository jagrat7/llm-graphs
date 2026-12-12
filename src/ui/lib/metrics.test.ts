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
import { isSource } from "#/ui/lib/sources"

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

/** The providers info as the API may answer it: each metric's sources in any default order. */
const reordered = fc
  .record(
    Object.fromEntries(
      Object.entries(info.metricProviders).map(([key, sources]) => [
        key,
        fc.shuffledSubarray(sources, { minLength: sources.length }),
      ]),
    ),
  )
  .map((providers) => ({
    ...info,
    metricProviders: { ...info.metricProviders, ...providers },
  }))

describe("resolveSource", () => {
  it.prop([anyMetric, sourceParam, fc.option(provider), reordered])(
    "keeps a requested source that reports the metric, else the score's, else the first offered",
    (chosen, source, scoreSource, answered) => {
      const resolved = resolveSource(chosen, source, answered, scoreSource)
      const offered = metricProviders(chosen, answered)
      const reports = (each: string | null | undefined) =>
        answered.metricProviders[METRIC_CONFIG[chosen].dataKey].some((item) => item === each)

      expect(isSource(resolved, answered)).toBe(true)
      if (chosen === "cost" || chosen === "duration") return
      expect(resolved).toBe(
        reports(source) ? source : reports(scoreSource) ? scoreSource : offered[0],
      )
    },
  )

  it.prop([
    fc.constantFrom("cost" as const, "duration" as const),
    sourceParam,
    fc.option(provider),
  ])(
    "reads task cost and time from the score's benchmark, or the board a ratings-only one names",
    (chosen, source, scoreSource) => {
      const resolved = resolveSource(chosen, source, info, scoreSource)

      if (scoreSource == null) {
        // Without a score axis, cost and duration come from one benchmark that has both.
        expect(resolved).toBe(resolveSource(chosen === "cost" ? "duration" : "cost", source, info))
        return
      }
      const board = info.sources[scoreSource].taskCostsFrom
      const reports = metricProviders(chosen, info).includes(scoreSource)

      expect(resolved).toBe(board != null && !reports ? board : scoreSource)
    },
  )
})

describe("formatMetric", () => {
  it.prop([reported, fc.double({ min: -1e9, max: 1e9, noNaN: true })])(
    "writes any finite value as text, and a missing one as a dash",
    ([chosen, source], value) => {
      const text = formatMetric(value, chosen, source, info)

      const { format } = metricPresentation(chosen, source, info)

      expect(text).not.toMatch(/NaN|Infinity|undefined/)
      expect(text).not.toBe("")
      // A source's own units: an index, rating or horizon is never written as a percent.
      if (chosen === "duration") expect(text).toMatch(/^\d+[hms]( \d+[ms])?$/)
      else if (format === "percent") expect(text.endsWith("%")).toBe(true)
      else if (format === "hours") expect(text.endsWith(" h")).toBe(true)
      else if (format === "currency") expect(text).toMatch(/^\$-?[\d,.]+$/)
      else if (format === "integer") expect(text).toMatch(/^-?[\d,]+$/)
      else expect(text).not.toContain("%")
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
      // A compact unit, and none on a duration, whose ticks name their own.
      expect(caption).not.toMatch(/ · |\$\/M tokens|tokens\/s/)
      if (chosen === "duration" && scale === "linear") expect(caption).toBe(label)
      if (scale === "log")
        expect(caption.replace(/(, )?log scale\)$/, ")").replace(/ \(\)$/, "")).toBe(
          metricAxisLabel(chosen, source, info),
        )
    },
  )
})

describe("axis titles", () => {
  it.prop([reported, fc.option(fc.string({ minLength: 1 }), { nil: undefined })])(
    "write the metric's name and full unit, with the source's note when the API sends one",
    ([chosen, source], note) => {
      const key = METRIC_CONFIG[chosen].dataKey
      const answered =
        source == null || note == null
          ? info
          : { ...info, notes: { ...info.notes, [source]: { ...info.notes[source], [key]: note } } }
      const { label, unit } = metricPresentation(chosen, source, answered)
      const sent = source == null ? null : answered.notes[source][key]

      expect(metricAxisTitle(chosen, source, answered)).toBe(
        `${label} · ${unit}${sent == null ? "" : ` (${sent})`}`,
      )
    },
  )
})

describe("ratio metrics", () => {
  it.prop([reported])(
    "let a ratio metric or a time horizon go log, never a percentage",
    ([chosen, source]) => {
      const { format } = metricPresentation(chosen, source, info)

      if (METRIC_CONFIG[chosen].ratio || format === "hours")
        expect(isRatioMetric(chosen, source, info)).toBe(true)
      if (format === "percent") expect(isRatioMetric(chosen, source, info)).toBe(false)
    },
  )
})
