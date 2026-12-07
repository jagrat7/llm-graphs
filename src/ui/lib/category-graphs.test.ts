import { fc, it, test } from "@fast-check/vitest"
import { expect } from "vitest"

import type { CategoryGraph } from "./category-graphs"

import { aggregateModels } from "#/server/services/model-aggregator/derive"
import { allFixtureInputs } from "#/server/services/model-aggregator/fixture-inputs"
import { ProvidersService } from "#/server/services/providers"
import {
  activeCategoryGraph,
  CATEGORY_GRAPHS,
  categoryGraphSearch,
  graphSources,
  pinnedModels,
  tabSources,
} from "./category-graphs"
import { graphSearchArbitrary, providerNames } from "./graph-arbitraries"
import { axisSettings, categoryGraphModels } from "./graph-state"
import { METRICS, metricProviders } from "./metrics"

const info = ProvidersService.info()
const TABS = CATEGORY_GRAPHS.map((graph) => graph.key)

test("every category opens a graph read from one of its own benchmarks", () => {
  for (const graph of CATEGORY_GRAPHS) {
    const search = categoryGraphSearch(graph, info)

    expect(search, graph.key).not.toBeNull()
    expect(info.sources[axisSettings(search!, info).y.source!].category).toBe(graph.category)
  }
})

test("coding opens on the default score benchmark", () => {
  expect(categoryGraphSearch(CATEGORY_GRAPHS[0], info)?.ySource).toBe(info.metricProviders.score[0])
})

test("a category's graph lights its own tab", () => {
  for (const graph of CATEGORY_GRAPHS) {
    const axes = axisSettings(categoryGraphSearch(graph, info)!, info)

    expect(activeCategoryGraph(axes, info)).toBe(graph.key)
  }
})

/** A tab, one of its category's benchmarks for Y, and any other axes. */
const onTab = fc
  .constantFrom(...CATEGORY_GRAPHS)
  .chain((graph) =>
    fc.record({
      graph: fc.constant(graph),
      ySource: fc.constantFrom(
        ...metricProviders(graph.y, info).filter(
          (source) => info.sources[source].category === graph.category,
        ),
      ),
      x: fc.constantFrom(...METRICS.filter((metric) => metric !== graph.y)),
      z: fc.option(fc.constantFrom(...METRICS.filter((metric) => metric !== graph.y)), {
        nil: undefined,
      }),
    }),
  )
  .filter(({ x, z }) => x !== z)

it.prop([onTab])(
  "keeps a tab lit on any benchmark of its category, and with any other axes",
  ({ graph, ySource, x, z }) => {
    const axes = axisSettings({ x, y: graph.y, z, ySource }, info)

    expect(activeCategoryGraph(axes, info)).toBe(graph.key)
    expect(tabSources(metricProviders(graph.y, info), graph.key, info)).toContain(ySource)
  },
)

test("a chart no category describes lights no tab", () => {
  const axes = axisSettings({ x: "price", y: "score", ySource: "artificialAnalysis" }, info)

  expect(activeCategoryGraph(axes, info)).toBeNull()
})

test("speech to speech compares speech reasoning with conversational dynamics", () => {
  const graph = CATEGORY_GRAPHS.find(({ key }) => key === "speech-to-speech")!

  expect(categoryGraphSearch(graph, info)).toEqual({
    x: "dynamics",
    y: "score",
    xSource: "fullDuplexBench",
    ySource: "bigBenchAudio",
  })
})

test("a tab's Y axis offers only its own benchmarks, and every one of them", () => {
  const scores = metricProviders("score", info)

  for (const graph of CATEGORY_GRAPHS) {
    for (const source of tabSources(metricProviders(graph.y, info), graph.key, info))
      expect(info.sources[source].category, source).toBe(graph.category)
  }
  expect(tabSources(scores, "video", info).length).toBeLessThan(scores.length)
})

test("a chart off every tab offers every benchmark", () => {
  const scores = metricProviders("score", info)

  expect(tabSources(scores, null, info)).toEqual(scores)
})

const FOLLOWS_SCORE = new Set(["cost", "duration"])

it.prop([
  fc.uniqueArray(fc.constantFrom(...METRICS), { minLength: 2, maxLength: 2 }),
  fc.shuffledSubarray(providerNames(info)),
])(
  "reads a graph's axes from its candidates, from one benchmark when one publishes both, and as the chart resolves them",
  ([y, x], candidates) => {
    const publishes = (metric: (typeof METRICS)[number]) =>
      candidates.filter((candidate) => metricProviders(metric, info).includes(candidate))
    const both = publishes(y).filter((candidate) => publishes(x).includes(candidate))
    const search = graphSources(y, x, candidates, info)

    if (
      both.length === 0 &&
      (publishes(y).length === 0 || publishes(x).length === 0 || FOLLOWS_SCORE.has(x))
    ) {
      expect(search).toBeNull()
      return
    }
    expect(search).not.toBeNull()
    const { xSource, ySource } = search!
    // Task cost and duration follow the score's benchmark, so they never name their own.
    expect(xSource === undefined).toBe(FOLLOWS_SCORE.has(x))
    if (both.length > 0) {
      expect(ySource).toBe(both[0])
      if (xSource !== undefined) expect(xSource).toBe(ySource)
    } else {
      expect(ySource).toBe(publishes(y)[0])
      expect(xSource).toBe(publishes(x)[0])
    }
    // Without a Score axis, task cost and duration have no benchmark to follow; no graph asks that.
    if (FOLLOWS_SCORE.has(y) || (FOLLOWS_SCORE.has(x) && y !== "score")) return
    const axes = axisSettings(search!, info)
    expect(axes.y.source).toBe(ySource)
    expect(axes.x.source).toBe(xSource ?? ySource)
  },
)

const pinsArbitrary = fc.dictionary(
  fc.constantFrom(...TABS),
  fc.array(fc.constantFrom("seedance-2-0", "veo-3-1", "claude-opus-5-5", "unknown")),
)

const anySearch = fc.oneof(
  graphSearchArbitrary(info),
  onTab.map(({ graph, ySource, x, z }) => ({ x, y: graph.y, z, ySource })),
)

it.prop([anySearch, pinsArbitrary])(
  "opens a tab on its own MCP pins, else its pins in code, and never on another tab's",
  (search, pins) => {
    const axes = axisSettings(search, info)
    const tab = activeCategoryGraph(axes, info)
    const graph: CategoryGraph | undefined = CATEGORY_GRAPHS.find(({ key }) => key === tab)
    const pinned = pinnedModels(axes, info, pins)

    if (tab == null) expect(pinned).toEqual([])
    else expect(pinned).toEqual(pins[tab] ?? graph?.pinned ?? [])
  },
)

test("every pin in code is a model its tab can draw", () => {
  const { snapshot } = aggregateModels(allFixtureInputs())

  for (const graph of CATEGORY_GRAPHS) {
    const pinned: ReadonlyArray<string> = (graph as CategoryGraph).pinned ?? []
    const drawn = categoryGraphModels(graph, info, snapshot)

    for (const id of pinned) expect(drawn.has(id), `${graph.key} pins ${id}`).toBe(true)
  }
})
