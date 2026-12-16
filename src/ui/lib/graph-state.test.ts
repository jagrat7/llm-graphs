import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import type { GraphSearch } from "#/ui/lib/graph-state"

import { aggregateModels } from "#/server/services/model-aggregator/derive"
import { allFixtureInputs } from "#/server/services/model-aggregator/fixture-inputs"
import { ProvidersService } from "#/server/services/providers"
import {
  axisBindings,
  axisSettings,
  compatibleComparison,
  hasMeaningfulComparison,
  scoreSourceOf,
  shareSources,
  switchedGraph,
  upgradeLegacySearch,
} from "#/ui/lib/graph-state"
import { activeCategoryGraph, CATEGORY_GRAPHS } from "#/ui/lib/category-graphs"
import { graphSearchArbitrary } from "#/ui/lib/graph-arbitraries"
import { METRIC_CONFIG } from "#/ui/lib/metrics"
import { offeredVariants } from "#/ui/lib/model-view"

const info = ProvidersService.info()
const TABS = CATEGORY_GRAPHS.map((graph) => graph.key)
const { snapshot } = aggregateModels(allFixtureInputs())

/** What a recipient's page reads from a shared link. */
function openShared(search: GraphSearch) {
  return upgradeLegacySearch({ ...search, ...shareSources(search, info) })
}

/** A link as the page reads it, old AA cost links already upgraded. */
const searchArbitrary = graphSearchArbitrary(info).map((search) =>
  upgradeLegacySearch({ ...search }),
)

describe("shared link sources", () => {
  it.prop([
    fc.shuffledSubarray(["score", "cost", "duration"] as const, { minLength: 3 }),
    fc.string().map((name) => `retired-${name}`),
  ])(
    "keeps score, cost and duration together when the linked source is gone",
    ([x, y, z], source) => {
      const search = { x, y, z, xSource: source, ySource: source, zSource: source }
      const axes = axisSettings(search, info)
      const bindings = axisBindings(axes, info)

      expect(new Set(bindings.map((binding) => binding.source)).size).toBe(1)
      expect(hasMeaningfulComparison(search, info, snapshot)).toBe(true)
    },
  )

  it.prop([searchArbitrary])(
    "opens a shared link on the same axes and sources the sharer saw",
    (search) => {
      expect(axisSettings(openShared(search), info)).toEqual(axisSettings(search, info))
    },
  )

  it.prop([searchArbitrary])(
    "pins task axes directly only without a score and sharing again changes nothing",
    (search) => {
      const sources = shareSources(search, info)

      for (const axis of ["x", "y", "z"] as const) {
        const metric = search[axis]
        const source = sources[`${axis}Source`]

        if (
          metric == null ||
          ([search.x, search.y, search.z].includes("score") &&
            (metric === "cost" || metric === "duration"))
        )
          expect(source).toBeUndefined()
        else expect(info.metricProviders[METRIC_CONFIG[metric].dataKey]).toContain(source)
      }
      expect(shareSources(openShared(search), info)).toEqual(sources)
    },
  )

  it.prop([graphSearchArbitrary(info), fc.subarray(["x", "y", "z"] as const)])(
    "reads an old link's explicit AA cost as token price, touches nothing else, and upgrades once",
    (search, legacy) => {
      const old: GraphSearch = { ...search }
      for (const axis of legacy) {
        if (old[axis] == null) continue
        old[axis] = "cost"
        old[`${axis}Source`] = "artificialAnalysis"
      }
      const upgraded = upgradeLegacySearch({ ...old })

      for (const axis of ["x", "y", "z"] as const) {
        const wasLegacy = old[axis] === "cost" && old[`${axis}Source`] === "artificialAnalysis"

        expect(upgraded[axis]).toBe(wasLegacy ? "price" : old[axis])
        expect(upgraded[`${axis}Source`]).toBe(old[`${axis}Source`])
      }
      expect(upgradeLegacySearch({ ...upgraded })).toEqual(upgraded)
    },
  )
})

describe("the points a chart offers", () => {
  it.prop([searchArbitrary])(
    "read every value from its own axis's source, so a rating and a board's cost never mix",
    (search) => {
      const bindings = axisBindings(axisSettings(search, info), info)

      for (const model of offeredVariants(snapshot, bindings))
        for (const { metric, source } of bindings)
          if (model[metric] != null) expect(model.sources[metric]).toBe(source)
    },
  )

  // Regression: 1c0a71c, AA's HappyHorse-1.1 and Nano Banana 2 Lite stayed apart from DesignArena's
  // spellings, so AA's arena charts dropped them for want of DesignArena's cost and time.
  it("plots AA's arena ratings against DesignArena's cost and time for models the two spell apart", () => {
    const joined = [
      ["artificialAnalysisVideo", "designArenaVideo", "happy-horse-1-1"],
      ["artificialAnalysisVideo", "designArenaVideo", "happy-horse-1-0"],
      ["artificialAnalysisImage", "designArena", "gemini-3-1-flash-lite-image"],
    ] as const

    for (const [score, costs, id] of joined)
      for (const x of ["cost", "duration"] as const) {
        const axes = axisSettings({ x, y: "score", ySource: score }, info)
        const model = offeredVariants(snapshot, axisBindings(axes, info)).find(
          (candidate) => candidate.model === id,
        )
        const metric = METRIC_CONFIG[x].dataKey

        expect(model?.[metric] ?? null, `${id} ${x}`).not.toBeNull()
        expect(model?.sources, `${id} ${x}`).toMatchObject({ score, [metric]: costs })
      }
  })
})

describe("switching benchmarks", () => {
  it.prop([searchArbitrary], { numRuns: 60 })(
    "keeps a chart that compares, and otherwise moves only to one that does, on the same score benchmark",
    (search) => {
      const kept = compatibleComparison(search, info, snapshot)

      if (hasMeaningfulComparison(search, info, snapshot)) expect(kept).toBe(search)
      else if (kept !== search) {
        expect(hasMeaningfulComparison(kept, info, snapshot)).toBe(true)
        expect(scoreSourceOf(axisSettings(kept, info))).toBe(
          scoreSourceOf(axisSettings(search, info)),
        )
        if (search.z == null) expect(kept.z).toBeUndefined()
      }
    },
  )
})

describe("a Y benchmark from another chip", () => {
  const picks = {
    models: ["image-default"],
    view: "bars" as const,
    log: ["cost" as const],
    linear: ["score" as const],
  }

  it.prop([graphSearchArbitrary(info), fc.option(fc.constantFrom(...TABS), { nil: null })])(
    "drops the last chip's models and view when the chart moves to another chip, and keeps them otherwise",
    (next, from) => {
      const to = activeCategoryGraph(axisSettings(next, info), info)
      const { search, moved } = switchedGraph({ ...next, ...picks }, from, info)

      expect(moved).toBe(from != null && to != null && to !== from)
      expect(search).toEqual(
        moved
          ? { ...next, models: undefined, view: undefined, log: undefined, linear: undefined }
          : { ...next, ...picks },
      )
    },
  )
})
