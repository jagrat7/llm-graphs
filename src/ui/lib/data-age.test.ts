import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import type { ProviderName } from "#/server/api"

import { ProvidersService } from "#/server/services/providers"
import { ageRange, shortAge, sourceAges } from "./data-age"

const MINUTE = 60_000
const UNITS = { m: MINUTE, h: 60 * MINUTE, d: 24 * 60 * MINUTE } as const
const TEN_YEARS = 10 * 365 * UNITS.d

/** The span a label stands for, in milliseconds: "9h" is [9h, 10h). */
function span(label: string) {
  if (label === "now") return { from: 0, to: MINUTE }
  const [suffix, unit] = Object.entries(UNITS).find(([each]) => label.endsWith(each))!
  const count = Number(label.slice(0, -suffix.length))

  return { from: count * unit, to: (count + 1) * unit }
}

const age = fc.integer({ min: 0, max: TEN_YEARS })

describe("shortAge", () => {
  it.prop([age])("names the largest whole unit an age has reached, never rounding up", (ms) => {
    const label = shortAge(ms)
    const { from, to } = span(label)

    expect(label).toMatch(/^(now|([1-9]|[1-5]\d)m|([1-9]|1\d|2[0-3])h|[1-9]\d*d)$/)
    expect(ms).toBeGreaterThanOrEqual(from)
    expect(ms).toBeLessThan(to)
  })

  it.prop([age, age])("never reads an older age as fresher", (a, b) => {
    const [younger, older] = a <= b ? [a, b] : [b, a]

    expect(span(shortAge(younger)).from).toBeLessThanOrEqual(span(shortAge(older)).from)
  })
})

describe("ageRange", () => {
  it.prop([age, age])(
    "spans the freshest source to the stalest, collapsing when both ends read the same",
    (a, b) => {
      const [newest, oldest] = a <= b ? [a, b] : [b, a]
      const range = ageRange(newest, oldest)

      if (shortAge(newest) !== shortAge(oldest))
        expect(range).toBe(`${shortAge(newest)} – ${shortAge(oldest)} ago`)
      else if (oldest < MINUTE) expect(range).toBe("just now")
      else expect(range).toBe(`${shortAge(oldest)} ago`)
    },
  )
})

describe("sourceAges", () => {
  const { displayNames } = ProvidersService.info()
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the record's keys are provider names
  const providers = Object.keys(displayNames) as Array<ProviderName>
  const now = Date.parse("2026-12-02T12:00:00Z")
  const stamp = fc
    .integer({ min: now - TEN_YEARS, max: now + UNITS.d })
    .map((ms) => new Date(ms).toISOString())
  const fetchedAt = fc.dictionary(
    fc.constantFrom(...providers, "modelsDev"),
    fc.option(stamp, { nil: null }),
  )

  it.prop([fetchedAt])(
    "names each source, orders them freshest first, puts sources without data last, and never reads an age below zero",
    (stamps) => {
      const ages = sourceAges(stamps, displayNames, now)
      const known = ages.map((source) => source.ageMs).filter((ms) => ms != null)

      expect(ages.map((source) => source.key).toSorted()).toEqual(Object.keys(stamps).toSorted())
      expect(ages.slice(0, known.length).every((source) => source.ageMs != null)).toBe(true)
      expect(known).toEqual(known.toSorted((a, b) => a - b))
      for (const { key, name, logo, ageMs } of ages) {
        const stamped = stamps[key]
        const provider = providers.find((each) => each === key)

        expect(ageMs).toBe(stamped ? Math.max(0, now - Date.parse(stamped)) : null)
        expect([name, logo]).toEqual(
          provider == null
            ? ["models.dev catalog", "modelsDevListing"]
            : [displayNames[provider], provider],
        )
      }
    },
  )
})
