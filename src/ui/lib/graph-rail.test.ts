import { describe, expect, it } from "vitest"

import type { GraphSearch } from "./graph-state"

import { aggregateModels } from "#/server/services/model-aggregator/derive"
import { allFixtureInputs } from "#/server/services/model-aggregator/fixture-inputs"
import { ProvidersService } from "#/server/services/providers"
import { CATEGORY_GRAPHS, categoryGraphSearch } from "./category-graphs"
import { comparisonModels } from "./comparison-view"
import { graphRail } from "./graph-rail"

const info = ProvidersService.info()
const { snapshot } = aggregateModels(allFixtureInputs())
const settings = { hiddenProviders: [] }

function railFor(search: GraphSearch) {
  const picks = comparisonModels(snapshot, info, search, settings).defaultModels

  return graphRail(search, info, snapshot, settings, picks, [])
}

describe("graph rail", () => {
  const coding = categoryGraphSearch(CATEGORY_GRAPHS[0], info)!

  it("offers the category's own graph first, then the others it can draw", () => {
    const rail = railFor(coding)

    expect(rail.length).toBeGreaterThan(1)
    expect(rail[0].x).toBe(CATEGORY_GRAPHS[0].x)
    expect(new Set(rail.map((graph) => graph.x)).size).toBe(rail.length)
    for (const graph of rail) expect(graph.plot.points.length).toBeGreaterThan(0)
  })

  it("keeps the X on screen in the rail even when it is not a usual one", () => {
    const rail = railFor({ ...coding, x: "context" })

    expect(rail.map((graph) => graph.x)).toContain("context")
  })

  it("plots only the picked models", () => {
    const [first] = comparisonModels(snapshot, info, coding, settings).defaultModels
    const rail = graphRail(coding, info, snapshot, settings, [first], [])

    for (const graph of rail) {
      for (const point of graph.plot.points) expect(point.model.model).toBe(first)
    }
  })

  it("is empty for a 3D chart and for a chart no category describes", () => {
    expect(railFor({ ...coding, z: "price" })).toEqual([])
    expect(railFor({ x: "price", y: "score", ySource: "artificialAnalysis" })).toEqual([])
  })
})
