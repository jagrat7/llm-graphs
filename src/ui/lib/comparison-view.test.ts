import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import { aggregateModels } from "#/server/services/model-aggregator/derive"
import { allFixtureInputs } from "#/server/services/model-aggregator/fixture-inputs"
import { ProvidersService } from "#/server/services/providers"

import { activeCategoryGraph, CATEGORY_GRAPHS, categoryGraphSearch } from "./category-graphs"
import { comparisonModels, comparisonSlice } from "./comparison-view"
import { graphSearchArbitrary } from "./graph-arbitraries"
import { axisBindings, axisSettings, graphCases } from "./graph-state"
import { METRICS, metricProviders } from "./metrics"
import { PHONE_PICK_LIMITS } from "./model-view"
import { DEFAULT_SETTINGS } from "./settings"

const info = ProvidersService.info()
const { snapshot } = aggregateModels(allFixtureInputs())
const search = { x: "cost", y: "score" } as const
const settings = DEFAULT_SETTINGS

const VENDORS = [...new Set(snapshot.entries.flatMap((entry) => entry.vendor ?? []))]

/** Mostly charts the site offers, so most draw models; some with sources a link got wrong. */
const searchArbitrary = fc.oneof(
  { arbitrary: fc.constantFrom(...graphCases(info).map((item) => item.search)), weight: 3 },
  { arbitrary: graphSearchArbitrary(info), weight: 1 },
)

const settingsArbitrary = fc.record({
  hiddenProviders: fc.subarray(VENDORS, { maxLength: 6 }),
  phone: fc.boolean(),
  pins: fc.dictionary(
    fc.constantFrom(...CATEGORY_GRAPHS.map((graph) => graph.key)),
    fc.array(fc.constantFrom(...snapshot.entries.slice(0, 40).map((entry) => entry.id), "unknown")),
  ),
})

describe("comparison slice", () => {
  it.prop([searchArbitrary, settingsArbitrary])(
    "opens on the same models the whole snapshot would",
    (chart, device) => {
      const whole = comparisonModels(snapshot, info, chart, device)
      const slice = comparisonSlice(snapshot, info, chart, null, device)

      expect(slice.defaultModels).toEqual(whole.defaultModels)
      expect(comparisonModels(slice.snapshot, info, chart, device).models).toEqual(
        whole.models.filter((model) => whole.defaultModels.includes(model.model)),
      )
    },
  )

  it.prop([
    searchArbitrary,
    settingsArbitrary,
    fc.array(fc.oneof(fc.constantFrom(...snapshot.entries.map((entry) => entry.id)), fc.string()), {
      maxLength: 8,
    }),
  ])(
    "carries only the picked models, on the axes' sources, and draws them as the whole snapshot does",
    (chart, device, picks) => {
      const whole = comparisonModels(snapshot, info, chart, device)
      const slice = comparisonSlice(snapshot, info, chart, picks, device)
      const sources = new Set<string>(
        axisBindings(axisSettings(chart, info), info).map((binding) => binding.source),
      )

      expect(slice.snapshot.entries).toEqual(
        snapshot.entries.filter((entry) => picks.includes(entry.id)),
      )
      for (const [source, rows] of Object.entries(slice.snapshot.variants)) {
        if (!sources.has(source)) expect(rows).toEqual([])
        expect(rows.every((row) => picks.includes(row.entryId))).toBe(true)
      }
      const vendors = new Set(slice.snapshot.entries.map((entry) => entry.vendor))
      expect(Object.keys(slice.snapshot.logos).every((vendor) => vendors.has(vendor))).toBe(true)
      expect(comparisonModels(slice.snapshot, info, chart, device).models).toEqual(
        whole.models.filter((model) => picks.includes(model.model)),
      )
    },
  )
})

describe("comparison models", () => {
  it.prop([searchArbitrary, settingsArbitrary])(
    "leave hidden providers out of the picker and the opening picks alike",
    (chart, device) => {
      const { models, defaultModels } = comparisonModels(snapshot, info, chart, device)
      const vendorOf = new Map(models.map((model) => [model.model, model.vendor]))

      for (const model of models)
        expect(model.vendor != null && device.hiddenProviders.includes(model.vendor)).toBe(false)
      expect(defaultModels.every((id) => vendorOf.has(id))).toBe(true)
      expect(new Set(defaultModels).size).toBe(defaultModels.length)
    },
  )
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

  it.prop([searchArbitrary, settingsArbitrary])(
    "offers what the desktop offers, and opens on at most a few labs, one model each",
    (chart, device) => {
      const desktop = comparisonModels(snapshot, info, chart, { ...device, phone: false })
      const { models, defaultModels } = comparisonModels(snapshot, info, chart, {
        ...device,
        phone: true,
      })

      expect(models).toEqual(desktop.models)
      expect(defaultModels.length).toBeLessThanOrEqual(PHONE_PICK_LIMITS.count)
      expect(defaultModels.length).toBeLessThanOrEqual(desktop.defaultModels.length)
      const unpinned = comparisonModels(snapshot, info, chart, { ...device, phone: true, pins: {} })
      const vendorOf = new Map(models.map((model) => [model.model, model.vendor]))
      const vendors = unpinned.defaultModels.map((id) => vendorOf.get(id))
      expect(new Set(vendors).size).toBe(vendors.length)
    },
  )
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

describe("on a graph tab", () => {
  // Every benchmark of the tab's category on Y, against every X metric.
  const charts = CATEGORY_GRAPHS.flatMap((graph) =>
    metricProviders(graph.y, info)
      .filter((source) => info.sources[source].category === graph.category)
      .flatMap((ySource) => METRICS.map((x) => ({ graph, chart: { x, y: graph.y, ySource } }))),
  ).filter(({ graph, chart }) => activeCategoryGraph(axisSettings(chart, info), info) === graph.key)

  it("offers only models with a row in the tab's category", () => {
    expect(charts.length).toBeGreaterThan(CATEGORY_GRAPHS.length)
    for (const { graph, chart } of charts) {
      const inCategory = new Set(
        [...new Set(Object.values(info.metricProviders).flat())]
          .filter((source) => info.sources[source].category === graph.category)
          .flatMap((source) => snapshot.variants[source].map((row) => row.entryId)),
      )
      const { models } = comparisonModels(snapshot, info, chart, settings)

      expect(
        models.filter((model) => !inCategory.has(model.model)),
        JSON.stringify(chart),
      ).toEqual([])
    }
  })
})

describe("the Video tab", () => {
  const video = CATEGORY_GRAPHS.find((graph) => graph.key === "video")!
  const videoSearch = categoryGraphSearch(video, info)!

  it.each([
    ["a desktop", settings],
    ["a phone", { ...settings, phone: true }],
  ])("opens on Seedance on %s", (_, device) => {
    const { defaultModels } = comparisonModels(snapshot, info, videoSearch, device)

    expect(defaultModels).toContain("seedance-2-5")
    expect(comparisonSlice(snapshot, info, videoSearch, null, device).defaultModels).toEqual(
      defaultModels,
    )
  })

  it("opens on the pins set through the MCP in place of the code's", () => {
    const { defaultModels } = comparisonModels(snapshot, info, videoSearch, {
      ...settings,
      pins: { video: ["seedance-2-0"] },
    })

    expect(defaultModels).toContain("seedance-2-0")
    expect(defaultModels).not.toContain("seedance-2-5")
  })

  it("opens on the strongest models alone once the MCP pins nothing", () => {
    const unpinned = comparisonModels(snapshot, info, videoSearch, {
      ...settings,
      pins: { video: [] },
    })

    expect(unpinned.defaultModels).not.toContain("seedance-2-5")
  })
})
