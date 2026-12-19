import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import { ProvidersService } from "#/server/services/providers"
import { axisSettings, type GraphSearch } from "#/ui/lib/graph-state"
import { METRICS } from "#/ui/lib/metrics"
import { Route } from "#/ui/routes/index"

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the route's own search parser
const parseSearch = Route.options.validateSearch as (
  search: Record<string, unknown>,
) => GraphSearch & { log?: Array<string>; linear?: Array<string> }

const known = new Set<unknown>(METRICS)
const entry = fc.oneof(
  fc.constantFrom(...METRICS),
  fc.constantFrom("bogus", "Cost", "", "cost ", "log"),
  fc.string(),
  fc.integer(),
  fc.constant(null),
)
/** What a link can carry for a metric list: one value, several, or nothing usable. */
const metricList = fc.oneof(
  entry,
  fc.array(entry, { maxLength: 6 }),
  fc.constant(undefined),
  fc.dictionary(fc.string(), fc.string(), { maxKeys: 2 }),
)

/** One metric or several, keeping those this build knows; none when it knows none of them. */
function knownMetrics(value: unknown) {
  const metrics = (Array.isArray(value) ? value : [value]).filter((metric) => known.has(metric))

  return metrics.length > 0 ? metrics : undefined
}

describe("compare page link", () => {
  it.prop({ log: metricList, linear: metricList })(
    "keeps the known metrics of a log or linear list in order, and none when it names none",
    ({ log, linear }) => {
      const parsed = parseSearch({ log, linear })

      expect(parsed.log).toEqual(knownMetrics(log))
      expect(parsed.linear).toEqual(knownMetrics(linear))
    },
  )

  it.prop({ log: metricList, linear: metricList })(
    "never lets a bad log or linear list disturb the rest of the link",
    ({ log, linear }) => {
      const parsed = parseSearch({ x: "price", y: "speed", log, linear })

      expect([parsed.x, parsed.y]).toEqual(["price", "speed"])
    },
  )
})

const info = ProvidersService.info()
/** A benchmark and the metrics only it reported, all since removed, that old links still name. */
const REMOVED_SOURCES = ["metr", "higgsfieldArenaText"]
const REMOVED_METRICS = ["horizon80", "taskScore"]
const UNKNOWN = "no-such-thing"
const AXES = ["x", "y", "z", "xSource", "ySource", "zSource"] as const

/** An old link: any axis may name a current metric or source, a removed one, or nothing. */
const oldLink = fc.record(
  {
    x: fc.constantFrom(...METRICS, ...REMOVED_METRICS),
    y: fc.constantFrom(...METRICS, ...REMOVED_METRICS),
    z: fc.constantFrom(...METRICS, ...REMOVED_METRICS),
    xSource: fc.constantFrom(...ProvidersService.names, ...REMOVED_SOURCES),
    ySource: fc.constantFrom(...ProvidersService.names, ...REMOVED_SOURCES),
    zSource: fc.constantFrom(...ProvidersService.names, ...REMOVED_SOURCES),
  },
  { requiredKeys: [] },
)

describe("a link to a removed benchmark", () => {
  // Regression: #216, an old AA cost axis renamed to price took the price another axis named
  it("keeps a metric the link names over an old one the upgrade renamed to it", () => {
    const parsed = parseSearch({ x: "cost", y: "price", xSource: "artificialAnalysis" })

    expect(parsed.y).toBe("price")
    expect(parsed.x).not.toBe("price")
  })

  it.prop([oldLink])(
    "opens exactly as a link naming an unknown metric or source in its place",
    (link) => {
      const removed = new Set<string>([...REMOVED_METRICS, ...REMOVED_SOURCES])
      const unknown = Object.fromEntries(
        AXES.flatMap((key) =>
          link[key] == null ? [] : [[key, removed.has(link[key]) ? UNKNOWN : link[key]]],
        ),
      )
      const [parsed, fallback] = [parseSearch(link), parseSearch(unknown)]

      expect([parsed.x, parsed.y, parsed.z]).toEqual([fallback.x, fallback.y, fallback.z])
      const shown = [parsed.x, parsed.y, parsed.z].filter((metric) => metric != null)
      expect(new Set(shown).size).toBe(shown.length)
      // A current metric the link names first keeps its axis, wherever another axis fell back.
      const named: Array<string> = []
      for (const axis of ["x", "y", "z"] as const) {
        const metric = link[axis]
        if (metric == null || removed.has(metric)) continue
        if (!named.includes(metric) && metric !== "cost") expect(parsed[axis]).toBe(metric)
        named.push(metric)
      }
      expect(axisSettings(parsed, info)).toEqual(axisSettings(fallback, info))
    },
  )
})
