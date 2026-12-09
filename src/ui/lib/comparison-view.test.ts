import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import { aggregateModels } from "#/server/services/model-aggregator/derive"
import { allFixtureInputs } from "#/server/services/model-aggregator/fixture-inputs"
import { ProvidersService } from "#/server/services/providers"
import { PHONE_PICK_LIMITS } from "#/packages/contracts"

import { type CategoryGraph, CATEGORY_GRAPHS, categoryGraphSearch } from "./category-graphs"
import { comparisonModels, comparisonSlice, comparisonSources } from "./comparison-view"
import { graphSearchArbitrary } from "./graph-arbitraries"
import { axisBindings, axisSettings, categoryGraphModels, graphCases } from "./graph-state"
import { METRICS, metricProviders } from "./metrics"
import { DEFAULT_SETTINGS } from "./settings"

const info = ProvidersService.info()
const { snapshot } = aggregateModels(allFixtureInputs())
const settings = DEFAULT_SETTINGS

const vendorOf = new Map(snapshot.entries.map((entry) => [entry.id, entry.vendor]))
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

describe("the sources a chart reads", () => {
  /** The snapshot as a page holds it before the other sources' parts arrive. */
  function withOnly(sources: ReadonlyArray<string>): typeof snapshot {
    return {
      ...snapshot,
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the snapshot's own keys
      variants: Object.fromEntries(
        Object.entries(snapshot.variants).map(([source, rows]) => [
          source,
          sources.includes(source) ? rows : [],
        ]),
      ) as typeof snapshot.variants,
    }
  }

  it.prop([searchArbitrary, settingsArbitrary])(
    "draw and open the same chart as the whole snapshot",
    (chart, device) => {
      expect(
        comparisonModels(withOnly(comparisonSources(chart, info)), info, chart, device),
      ).toEqual(comparisonModels(snapshot, info, chart, device))
    },
  )

  it("include every score source when Score is off the chart, as the opening picks rank by them", () => {
    expect(comparisonSources({ x: "cost", y: "speed" }, info)).toEqual(
      expect.arrayContaining(metricProviders("score", info)),
    )
    expect(comparisonSources({ x: "cost", y: "score" }, info).length).toBeLessThan(
      metricProviders("score", info).length,
    )
  })
})

describe("comparison models", () => {
  it.prop([searchArbitrary, settingsArbitrary])(
    "leave hidden providers out of the picker and the opening picks alike",
    (chart, device) => {
      const { models, defaultModels } = comparisonModels(snapshot, info, chart, device)
      const offered = new Set(models.map((model) => model.model))

      for (const model of models)
        expect(model.vendor != null && device.hiddenProviders.includes(model.vendor)).toBe(false)
      expect(defaultModels.every((id) => offered.has(id))).toBe(true)
      expect(new Set(defaultModels).size).toBe(defaultModels.length)
    },
  )
})

describe("on a phone", () => {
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
      const vendorOfModel = new Map(models.map((model) => [model.model, model.vendor]))
      // A model without a vendor counts as its own lab.
      const vendors = unpinned.defaultModels.map((id) => vendorOfModel.get(id) ?? id)
      expect(new Set(vendors).size).toBe(vendors.length)
    },
  )
})

describe("a saved DesignArena pick", () => {
  // Regression: 930feb9, AA's "Seedream 5.0 Lite" renamed DesignArena's seedream-lite-5-0 and broke
  // links and saved picks to it.
  it("still loads on either arena's chart once both list the model", () => {
    const picks = ["seedream-lite-5-0"]

    for (const ySource of ["designArena", "artificialAnalysisImage"] as const) {
      const picked = { x: "cost", y: "score", ySource } as const
      const slice = comparisonSlice(snapshot, info, picked, picks, settings)
      const { models } = comparisonModels(slice.snapshot, info, picked, settings)

      expect(
        snapshot.variants[ySource].some((row) => row.entryId === picks[0]),
        ySource,
      ).toBe(true)
      expect(
        models.map((model) => model.model),
        ySource,
      ).toEqual(picks)
    }
  })
})

/** A tab, one of its category's benchmarks on Y, and any X. */
const onTab = fc.constantFrom(...CATEGORY_GRAPHS).chain((graph) =>
  fc.record({
    graph: fc.constant(graph),
    chart: fc.record({
      x: fc.constantFrom(...METRICS.filter((metric) => metric !== graph.y)),
      y: fc.constant(graph.y),
      ySource: fc.constantFrom(
        ...metricProviders(graph.y, info).filter(
          (source) => info.sources[source].category === graph.category,
        ),
      ),
    }),
  }),
)

describe("on a graph tab", () => {
  it.prop([onTab])("offers only models with a row in the tab's category", ({ graph, chart }) => {
    const inCategory = new Set(
      [...new Set(Object.values(info.metricProviders).flat())]
        .filter((source) => info.sources[source].category === graph.category)
        .flatMap((source) => snapshot.variants[source].map((row) => row.entryId)),
    )
    const { models } = comparisonModels(snapshot, info, chart, settings)

    expect(models.filter((model) => !inCategory.has(model.model))).toEqual([])
  })

  it.prop([
    fc.constantFrom(...CATEGORY_GRAPHS).chain((graph) => {
      const offered = [...categoryGraphModels(graph, info, snapshot)]

      return fc.record({
        graph: fc.constant(graph),
        // Pins stay within the vendor cap, so a phone's one model per lab keeps them to one each.
        mcp: fc.option(
          fc
            .subarray(offered, { maxLength: 2 })
            .filter((ids) => new Set(ids.map((id) => vendorOf.get(id))).size === ids.length),
          { nil: undefined },
        ),
      })
    }),
    fc.boolean(),
  ])(
    "opens on every model pinned for it that it offers, the MCP's pins over the code's, on a phone too",
    ({ graph, mcp }, phone) => {
      const search = categoryGraphSearch(graph, info)!
      const drawable = categoryGraphModels(graph, info, snapshot)
      const codePins: ReadonlyArray<string> = (graph as CategoryGraph).pinned ?? []
      const pinned = (mcp ?? codePins).filter((id) => drawable.has(id))
      const { defaultModels } = comparisonModels(snapshot, info, search, {
        ...settings,
        phone,
        pins: mcp == null ? {} : { [graph.key]: mcp },
      })

      for (const id of pinned) expect(defaultModels).toContain(id)
    },
  )
})
