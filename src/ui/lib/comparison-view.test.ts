import { describe, expect, it } from "vitest"

import { aggregateModels } from "#/server/services/model-aggregator/derive"
import { allFixtureInputs } from "#/server/services/model-aggregator/fixture-inputs"
import { ProvidersService } from "#/server/services/providers"

import { comparisonModels, comparisonSlice } from "./comparison-view"
import { PHONE_PICK_LIMITS } from "./model-view"
import { DEFAULT_SETTINGS } from "./settings"

const info = ProvidersService.info()
const { snapshot } = aggregateModels(allFixtureInputs())
const search = { x: "cost", y: "score" } as const
const settings = DEFAULT_SETTINGS

describe("comparison slice", () => {
  it("opens on the same models the whole snapshot would", () => {
    const whole = comparisonModels(snapshot, info, search, settings)
    const slice = comparisonSlice(snapshot, info, search, null, settings)

    expect(slice.defaultModels).toEqual(whole.defaultModels)
    expect(comparisonModels(slice.snapshot, info, search, settings).models).toEqual(
      whole.models.filter((model) => whole.defaultModels.includes(model.model)),
    )
  })

  it("carries only the picked models, on the axes' sources", () => {
    const { models } = comparisonModels(snapshot, info, search, settings)
    const picks = [...new Set(models.map((model) => model.model))].slice(0, 2)
    const slice = comparisonSlice(snapshot, info, search, picks, settings)

    expect(slice.snapshot.entries.map((entry) => entry.id).toSorted()).toEqual(picks.toSorted())
    for (const rows of Object.values(slice.snapshot.variants)) {
      expect(rows.every((row) => picks.includes(row.entryId))).toBe(true)
    }
    expect(Object.values(slice.snapshot.variants).filter((rows) => rows.length > 0).length).toBe(1)
    expect(Object.keys(slice.snapshot.logos).length).toBeLessThanOrEqual(picks.length)
  })
})

describe("on a phone", () => {
  const phone = { ...settings, phone: true }

  it("opens on a few of the desktop's strongest labs, one model each", () => {
    const desktop = comparisonModels(snapshot, info, search, settings)
    const { models, defaultModels } = comparisonModels(snapshot, info, search, phone)
    const vendorOf = new Map(models.map((model) => [model.model, model.vendor]))
    const vendors = defaultModels.map((id) => vendorOf.get(id))

    expect(defaultModels).toHaveLength(PHONE_PICK_LIMITS.count)
    expect(new Set(vendors).size).toBe(defaultModels.length)
    expect(defaultModels[0]).toBe(desktop.defaultModels[0])
    expect(models).toEqual(desktop.models)
  })

  it("draws the same opening picks from its slice as from the whole snapshot", () => {
    const whole = comparisonModels(snapshot, info, search, phone)
    const slice = comparisonSlice(snapshot, info, search, null, phone)

    expect(slice.defaultModels).toEqual(whole.defaultModels)
    expect(slice.snapshot.entries.map((entry) => entry.id).toSorted()).toEqual(
      whole.defaultModels.toSorted(),
    )
  })
})

describe("a saved DesignArena pick", () => {
  // Artificial Analysis spells it "Seedream 5.0 Lite", which sorts before DesignArena's spelling.
  const picks = ["seedream-lite-5-0"]

  it.each(["designArena", "artificialAnalysisImage"] as const)(
    "still loads on %s's chart once both arenas list the model",
    (ySource) => {
      const picked = { x: "cost", y: "score", ySource } as const
      const slice = comparisonSlice(snapshot, info, picked, picks, settings)
      const { models } = comparisonModels(slice.snapshot, info, picked, settings)

      expect(snapshot.variants.designArena.some((row) => row.entryId === picks[0])).toBe(true)
      expect(
        snapshot.variants.artificialAnalysisImage.some((row) => row.entryId === picks[0]),
      ).toBe(true)
      expect(models.map((model) => model.model)).toEqual(picks)
    },
  )
})
