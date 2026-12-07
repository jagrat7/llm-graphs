import { expect, test } from "vitest"

import { ProvidersService } from "#/server/services/providers"
import {
  activeCategoryGraph,
  CATEGORY_GRAPHS,
  categoryGraphSearch,
  tabSources,
} from "./category-graphs"
import { axisSettings } from "./graph-state"
import { metricProviders } from "./metrics"

const info = ProvidersService.info()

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

test("the tab stays lit on another benchmark of the category, and with another X", () => {
  const axes = axisSettings({ x: "duration", y: "score", ySource: "deepswe" }, info)

  expect(activeCategoryGraph(axes, info)).toBe("coding")
})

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
    const offered = tabSources(metricProviders(graph.y, info), graph.key, info)
    const ySource = axisSettings(categoryGraphSearch(graph, info)!, info).y.source!

    expect(offered, graph.key).toContain(ySource)
    for (const source of offered) {
      expect(info.sources[source].category, source).toBe(graph.category)
      // Any of them keeps the chart on the tab.
      const axes = axisSettings({ x: graph.x, y: graph.y, ySource: source }, info)
      expect(activeCategoryGraph(axes, info), source).toBe(graph.key)
    }
  }
  expect(tabSources(scores, "video", info).length).toBeLessThan(scores.length)
})

test("a chart off every tab offers every benchmark", () => {
  const scores = metricProviders("score", info)

  expect(tabSources(scores, null, info)).toEqual(scores)
})
