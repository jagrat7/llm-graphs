import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"

import type { CategoryGraph } from "./category-graphs"

import { ProvidersService } from "#/server/services/providers"
import {
  activeCategoryGraph,
  CATEGORY_GRAPHS,
  categoryGraphSearch,
  graphSources,
  openGraphs,
  parseCategoryList,
  pinnedModels,
  tabSources,
  toggleCategory,
} from "./category-graphs"
import { graphSearchArbitrary, providerNames } from "./graph-arbitraries"
import { axisSettings } from "./graph-state"
import { METRICS, metricProviders } from "./metrics"

const info = ProvidersService.info()
const TABS = CATEGORY_GRAPHS.map((graph) => graph.key)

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

const anySearch = fc.oneof(
  graphSearchArbitrary(info),
  onTab.map(({ graph, ySource, x, z }) => ({ x, y: graph.y, z, ySource })),
)

it.prop([onTab])(
  "opens each tab on its own category's benchmark, and keeps it lit on any of them with any other axes",
  ({ graph, ySource, x, z }) => {
    const opening = categoryGraphSearch(graph, info)

    expect(opening).not.toBeNull()
    const openingAxes = axisSettings(opening!, info)
    expect(info.sources[openingAxes.y.source!].category).toBe(graph.category)
    expect(activeCategoryGraph(openingAxes, info)).toBe(graph.key)
    expect(activeCategoryGraph(axisSettings({ x, y: graph.y, z, ySource }, info), info)).toBe(
      graph.key,
    )
  },
)

it.prop([anySearch])(
  "lights the tab whose metric is on Y from one of its benchmarks, and no tab when none is",
  (search) => {
    const axes = axisSettings(search, info)
    const tab = activeCategoryGraph(axes, info)
    const describing = CATEGORY_GRAPHS.filter(
      (graph) =>
        graph.y === axes.y.metric && info.sources[axes.y.source!].category === graph.category,
    ).map((graph) => graph.key)

    expect(tab).toBe(describing[0] ?? null)
  },
)

it.prop([fc.shuffledSubarray(providerNames(info)), fc.uniqueArray(fc.constantFrom(...TABS))])(
  "offers the Y axis exactly the open chips' benchmarks, in order, and every benchmark with none open",
  (sources, open) => {
    const categories = CATEGORY_GRAPHS.filter((graph) => open.includes(graph.key)).map(
      (graph) => graph.category as string,
    )
    const offered = tabSources(sources, open, info)

    expect(offered).toEqual(
      open.length === 0
        ? sources
        : sources.filter((source) => categories.includes(info.sources[source].category)),
    )
  },
)

it.prop([fc.uniqueArray(fc.constantFrom(...TABS)), fc.constantFrom(...TABS), fc.boolean()])(
  "opens a chip alone, or after the others with Shift, and closes just an open one",
  (open, key, add) => {
    const next = toggleCategory(open, key, add)

    if (open.includes(key)) expect(next).toEqual(open.filter((each) => each !== key))
    else expect(next).toEqual(add ? [...open, key] : [key])
  },
)

it.prop([
  fc.option(fc.constantFrom(...TABS), { nil: null }),
  fc.option(fc.uniqueArray(fc.constantFrom(...TABS)), { nil: undefined }),
])(
  "opens the chart's own chip last, alone without a list, none once the list is emptied, and the list off a chip",
  (active, listed) => {
    const open = openGraphs(active, listed)

    expect(new Set(open).size).toBe(open.length)
    if (active == null) {
      expect(open).toEqual(listed ?? [])
      return
    }
    if (listed?.length === 0) {
      expect(open).toEqual([])
      return
    }
    expect(open.at(-1)).toBe(active)
    expect(open.slice(0, -1)).toEqual((listed ?? []).filter((key) => key !== active))
  },
)

it.prop([
  fc.oneof(
    fc.constantFrom(...TABS),
    fc.array(fc.oneof(fc.constantFrom(...TABS), fc.string())),
    fc.anything(),
  ),
])("reads a link's chips as known keys, once each, a lone key as one chip", (value) => {
  const parsed = parseCategoryList(value)
  const list = typeof value === "string" ? [value] : value

  if (!Array.isArray(list)) {
    expect(parsed).toBeUndefined()
    return
  }
  expect(parsed).toEqual([
    ...new Set(list.filter((each): each is string => TABS.some((key) => key === each))),
  ])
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
