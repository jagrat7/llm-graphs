import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import type { Settings } from "#/ui/lib/settings"

import { parseJsonCookie } from "#/ui/lib/cookie-store"
import {
  changedSettings,
  DEFAULT_SETTINGS,
  isDefaultSettings,
  parseSettings,
  withoutHiddenProviders,
} from "#/ui/lib/settings"

const KEYS = ["hiddenProviders", "paretoFrontier", "vendorLogos", "paperGrid", "logScale"] as const

const settingsArbitrary: fc.Arbitrary<Settings> = fc.record({
  hiddenProviders: fc.array(fc.string()),
  paretoFrontier: fc.boolean(),
  vendorLogos: fc.boolean(),
  paperGrid: fc.boolean(),
  logScale: fc.option(fc.boolean(), { nil: undefined }),
})

/** Values no setting accepts: each setting is a boolean, an optional boolean, or a list of strings. */
const invalidValue = fc.oneof(
  fc.string(),
  fc.integer(),
  fc.constant(null),
  fc.array(fc.integer(), { minLength: 1 }),
  fc.dictionary(fc.string(), fc.jsonValue()),
)

/** What the cookie stores, read back as the next page load reads it. */
function roundTrip(settings: Settings) {
  const cookie = encodeURIComponent(JSON.stringify(changedSettings(settings)))

  return parseSettings(parseJsonCookie(decodeURIComponent(cookie)))
}

function isValidSettings(settings: Settings) {
  return (
    Object.keys(settings).every((key) => KEYS.some((known) => known === key)) &&
    Array.isArray(settings.hiddenProviders) &&
    settings.hiddenProviders.every((vendor) => typeof vendor === "string") &&
    typeof settings.paretoFrontier === "boolean" &&
    typeof settings.vendorLogos === "boolean" &&
    typeof settings.paperGrid === "boolean" &&
    (settings.logScale === undefined || typeof settings.logScale === "boolean")
  )
}

describe("settings", () => {
  it("starts on the defaults when this browser has never changed one", () => {
    expect(parseSettings(null)).toEqual({
      hiddenProviders: [],
      paretoFrontier: false,
      vendorLogos: true,
      paperGrid: true,
      logScale: undefined,
    })
  })

  it.prop([settingsArbitrary])("reads back every saved setting from the cookie", (settings) => {
    expect(roundTrip(settings)).toEqual(settings)
  })

  it.prop([settingsArbitrary])(
    "needs a cookie exactly when a setting differs from the defaults",
    (settings) => {
      const differs = KEYS.some(
        (key) => JSON.stringify(settings[key]) !== JSON.stringify(DEFAULT_SETTINGS[key]),
      )

      expect(isDefaultSettings(settings)).toBe(!differs)
      // The cookie keeps only the changes, so the rest follow whatever the defaults become.
      const changed = changedSettings(settings)
      for (const key of KEYS)
        if (key in changed) expect(changed[key]).not.toEqual(DEFAULT_SETTINGS[key])
    },
  )

  it.prop([settingsArbitrary, fc.subarray([...KEYS]), fc.array(invalidValue, { minLength: 5 })])(
    "keeps each valid field of a stored value and defaults each invalid one on its own",
    (settings, broken, garbage) => {
      const stored = {
        ...settings,
        ...Object.fromEntries(broken.map((key, i) => [key, garbage[i]])),
      }
      const expected = {
        ...settings,
        ...Object.fromEntries(broken.map((key) => [key, DEFAULT_SETTINGS[key]])),
      }

      expect(parseSettings(stored)).toEqual(expected)
    },
  )

  it.prop([fc.anything()])("always reads some valid settings, whatever was stored", (value) => {
    const settings = parseSettings(value)

    expect(isValidSettings(settings)).toBe(true)
    expect(parseSettings(settings)).toEqual(settings)
  })

  it.prop([fc.oneof(fc.string(), fc.double(), fc.boolean(), fc.array(fc.anything()))])(
    "falls back to the defaults when the stored value is not an object",
    (value) => {
      expect(parseSettings(value)).toEqual(DEFAULT_SETTINGS)
    },
  )

  it.prop([
    fc.array(fc.record({ id: fc.nat(), vendor: fc.option(fc.constantFrom("a", "b", "c", "d")) })),
    fc.subarray(["a", "b", "c", "d"]),
  ])(
    "drops hidden providers' models, keeps the rest in order, and keeps models without a vendor",
    (models, hidden) => {
      expect(withoutHiddenProviders(models, hidden)).toEqual(
        models.filter((model) => model.vendor == null || !hidden.includes(model.vendor)),
      )
    },
  )
})
