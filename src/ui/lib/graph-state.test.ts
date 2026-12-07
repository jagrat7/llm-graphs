import { it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import type { GraphSearch } from "#/ui/lib/graph-state"

import { aggregateModels } from "#/server/services/model-aggregator/derive"
import { allFixtureInputs } from "#/server/services/model-aggregator/fixture-inputs"
import { ProvidersService } from "#/server/services/providers"
import {
  axisBindings,
  axisSettings,
  categoryGraphModels,
  compatibleComparison,
  hasMeaningfulComparison,
  scoreSourceOf,
  shareSources,
  upgradeLegacySearch,
} from "#/ui/lib/graph-state"
import { CATEGORY_GRAPHS } from "#/ui/lib/category-graphs"
import { graphSearchArbitrary } from "#/ui/lib/graph-arbitraries"
import { metricProviders } from "#/ui/lib/metrics"
import { offeredVariants } from "#/ui/lib/model-view"

const info = ProvidersService.info()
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
  it("keeps task cost on a link whose score comes from Artificial Analysis", () => {
    const search: GraphSearch = { x: "cost", y: "score", ySource: "artificialAnalysis" }
    const opened = openShared(search)

    expect(opened.x).toBe("cost")
    expect(opened.xSource).toBeUndefined()
    expect(axisSettings(opened, info)).toEqual(axisSettings(search, info))
  })

  it.prop([searchArbitrary])(
    "opens a shared link on the same axes and sources the sharer saw",
    (search) => {
      expect(axisSettings(openShared(search), info)).toEqual(axisSettings(search, info))
    },
  )

  it.prop([searchArbitrary])(
    "pins each axis to one of its metric's sources, but never task cost or duration, and sharing again changes nothing",
    (search) => {
      const sources = shareSources(search, info)

      for (const axis of ["x", "y", "z"] as const) {
        const metric = search[axis]
        const source = sources[`${axis}Source`]

        if (metric == null || metric === "cost" || metric === "duration")
          expect(source).toBeUndefined()
        else expect(metricProviders(metric, info)).toContain(source)
      }
      expect(shareSources(openShared(search), info)).toEqual(sources)
    },
  )

  it("still reads an old explicit AA cost link as token price", () => {
    expect(upgradeLegacySearch({ x: "cost", xSource: "artificialAnalysis", y: "score" }).x).toBe(
      "price",
    )
  })
})

describe("ratings-only arenas", () => {
  it.each([
    ["artificialAnalysisImage", "designArena"],
    ["artificialAnalysisVideo", "designArenaVideo"],
  ])("plots %s's rating against what %s measures, never an empty chart", (score, costs) => {
    for (const x of ["cost", "duration"] as const) {
      const search: GraphSearch = { x, y: "score", ySource: score }
      const axes = axisSettings(search, info)

      expect(axes.y.source).toBe(score)
      expect(axes.x.source).toBe(costs)
      expect(compatibleComparison(search, info, snapshot)).toEqual(search)
      expect(hasMeaningfulComparison(search, info, snapshot)).toBe(true)
      // Every point's rating is the arena's own, and its cost the board's: two sources, no diagonal.
      for (const model of offeredVariants(snapshot, axisBindings(axes, info))) {
        expect(model.sources.score).toBe(score)
        expect(model.sources[x === "cost" ? "costPerTask" : "durationSeconds"]).toBe(costs)
      }
    }
  })

  // HappyHorse-1.1 is Happy Horse 1.1 there, and Nano Banana 2 Lite is Gemini 3.1 Flash Lite Image.
  it.each([
    ["artificialAnalysisVideo", "designArenaVideo", "happy-horse-1-1", 1035, 0.9, 191.344],
    ["artificialAnalysisVideo", "designArenaVideo", "happy-horse-1-0", 1030, 1.4, 201.553],
    ["artificialAnalysisImage", "designArena", "gemini-3-1-flash-lite-image", 1110, 0.034, 6.147],
  ] as const)(
    "plots %s's rating against %s's cost and time for %s",
    (score, costs, id, rating, cost, seconds) => {
      for (const [x, metric, value] of [
        ["cost", "costPerTask", cost],
        ["duration", "durationSeconds", seconds],
      ] as const) {
        const axes = axisSettings({ x, y: "score", ySource: score }, info)
        const model = offeredVariants(snapshot, axisBindings(axes, info)).find(
          (candidate) => candidate.model === id,
        )

        expect(model?.score).toBe(rating)
        expect(model?.[metric]).toBeCloseTo(value)
        expect(model?.sources).toMatchObject({ score, [metric]: costs })
      }
    },
  )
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

describe("the models a graph tab draws", () => {
  const [coding, video] = (["coding", "video"] as const).map((key) =>
    CATEGORY_GRAPHS.find((graph) => graph.key === key)!,
  )

  it("are the ones its opening chart offers, so a pin can be checked against them", () => {
    const drawn = categoryGraphModels(video, info, snapshot)

    expect(drawn.has("seedance-2-5")).toBe(true)
    expect(drawn.has("claude-opus-5-5")).toBe(false)
    expect(categoryGraphModels(coding, info, snapshot).has("claude-opus-5-5")).toBe(true)
  })
})
