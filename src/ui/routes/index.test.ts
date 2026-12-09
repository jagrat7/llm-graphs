import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import { METRICS } from "#/ui/lib/metrics"
import { Route } from "#/ui/routes/index"

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the route's own search parser
const parseSearch = Route.options.validateSearch as (search: Record<string, unknown>) => {
  x: string
  y: string
  log?: Array<string>
  linear?: Array<string>
}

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
