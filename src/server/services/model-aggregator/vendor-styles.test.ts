import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import { VENDOR_STYLES } from "../providers/models-dev/vendor-styles"
import { modelColors, oklch, vendorHue } from "./metadata"

const hexArb = fc
  .tuple(fc.nat(255), fc.nat(255), fc.nat(255))
  .map((channels) => `#${channels.map((value) => value.toString(16).padStart(2, "0")).join("")}`)
const greyArb = fc.nat(255).map((value) => `#${value.toString(16).padStart(2, "0").repeat(3)}`)
const brandArb = fc.oneof(
  fc.constantFrom(
    ...Object.values(VENDOR_STYLES)
      .flatMap((style) => (style.color ? [style.color] : []))
      .filter((color) => oklch(color).chroma > 0.05),
  ),
  hexArb.filter((color) => oklch(color).chroma > 0.05),
)

const entriesArb = fc.uniqueArray(
  fc.record({
    id: fc.string({ minLength: 1, maxLength: 6 }),
    vendor: fc.constantFrom(null, "acme", "globex", "anthropic", "openai"),
    releaseDate: fc.constantFrom(null, "2024-01-01", "2025-06-30", "2026-01-01", "2026-02-02"),
  }),
  { selector: (entry) => entry.id, maxLength: 12 },
)

const styleOf = (vendor: string) => VENDOR_STYLES[vendor]

type Entry = { id: string; vendor: string | null; releaseDate: string | null }

function newestFirst(entries: ReadonlyArray<Entry>, vendor: string) {
  return entries
    .filter((entry) => entry.vendor === vendor)
    .toSorted(
      (left, right) =>
        (right.releaseDate ?? "").localeCompare(left.releaseDate ?? "") ||
        left.id.localeCompare(right.id),
    )
}

function circularDistance(left: number, right: number) {
  const gap = Math.abs(left - right) % 360
  return Math.min(gap, 360 - gap)
}

describe("brand colours", () => {
  it("reads a brand colour's OKLCH hue", () => {
    expect(oklch("#D97757").hue).toBe(39)
    expect(oklch("#4285F4").hue).toBe(260)
  })

  it.prop([hexArb])("gives every colour a whole hue on the circle and a chroma", (color) => {
    const { hue, chroma } = oklch(color)

    expect(Number.isInteger(hue) && hue >= 0 && hue < 360).toBe(true)
    expect(chroma).toBeGreaterThanOrEqual(0)
  })

  it.prop([greyArb])("reads black, white and every grey as neutral", (color) => {
    expect(oklch(color).chroma).toBeLessThan(0.02)
  })

  it("gives every styled vendor a readable colour and tint", () => {
    for (const style of Object.values(VENDOR_STYLES)) {
      for (const color of [style.color, style.tint].filter((value) => value != null)) {
        expect(color).toMatch(/^#[0-9A-Fa-f]{6}$/)
      }
    }
  })
})

describe("model colours", () => {
  it.prop([entriesArb, fc.option(brandArb, { nil: undefined })])(
    "puts a vendor's models on distinct hues within 20° of its brand, the newest on the brand",
    (entries, color) => {
      const colors = modelColors(entries, () => (color ? { color } : undefined))

      expect([...colors.keys()].toSorted()).toEqual(entries.map((entry) => entry.id).toSorted())
      for (const entry of entries.filter((candidate) => candidate.vendor == null)) {
        expect(colors.get(entry.id)).toEqual({ hue: null })
      }
      for (const vendor of new Set(entries.map((entry) => entry.vendor))) {
        if (vendor == null) continue
        const brand = color ? oklch(color).hue : vendorHue(vendor)
        const hues = newestFirst(entries, vendor).map((entry) => colors.get(entry.id)?.hue ?? NaN)

        expect(hues[0]).toBe(brand)
        for (const hue of hues) expect(circularDistance(hue, brand)).toBeLessThanOrEqual(20)
        expect(new Set(hues.slice(0, 5)).size).toBe(Math.min(hues.length, 5))
        for (const entry of newestFirst(entries, vendor)) {
          expect(colors.get(entry.id)?.shade).toBeUndefined()
        }
      }
    },
  )

  it.prop([entriesArb, greyArb, fc.option(brandArb, { nil: undefined })])(
    "steps a black-and-white brand's models from ink toward grey, all on its tint hue",
    (entries, color, tint) => {
      const colors = modelColors(entries, () => ({ color, tint }))

      for (const vendor of new Set(entries.map((entry) => entry.vendor))) {
        if (vendor == null) continue
        const tintHue = tint ? oklch(tint).hue : vendorHue(vendor)
        const shaded = newestFirst(entries, vendor).map((entry) => colors.get(entry.id))

        expect(shaded[0]?.shade).toBe(0)
        for (const shade of shaded) {
          expect(shade?.hue).toBe(tintHue)
          expect([0, 1, 2]).toContain(shade?.shade)
        }
        expect(new Set(shaded.slice(0, 3).map((shade) => shade?.shade)).size).toBe(
          Math.min(shaded.length, 3),
        )
      }
    },
  )

  it.prop([
    entriesArb.chain((entries) =>
      fc.tuple(fc.constant(entries), fc.shuffledSubarray(entries, { minLength: entries.length })),
    ),
  ])("colours each model the same whatever order the models arrive in", ([entries, shuffled]) => {
    expect(modelColors(shuffled, styleOf)).toEqual(modelColors(entries, styleOf))
  })
})
