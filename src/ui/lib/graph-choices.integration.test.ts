// @vitest-environment jsdom
import { fc, it } from "@fast-check/vitest"
import { act, renderHook } from "@testing-library/react"
import { afterAll, beforeAll, expect, vi } from "vitest"

import type { CategoryKey } from "#/ui/lib/category-graphs"
import type { GraphChoices, SavedGraphChoices } from "#/ui/lib/graph-choices"

import { CHART_VIEWS } from "#/ui/lib/chart-views"
import { FakeCookieStore } from "#/ui/lib/fake-cookie-store"
import { parseSavedGraphChoices, saveGraphChoices, useGraphChoices } from "#/ui/lib/graph-choices"
import { METRICS } from "#/ui/lib/metrics"
import { GRAPH_CHOICES_COOKIE } from "#/packages/contracts"

const store = new FakeCookieStore()

beforeAll(() => {
  vi.stubGlobal("cookieStore", store)
})

afterAll(() => {
  vi.unstubAllGlobals()
})

const TABS = ["coding", "speed", "video"] as const satisfies ReadonlyArray<CategoryKey>

/** One control on a chart: its view, its Pareto toggle, or one metric's log scale. */
const change = fc.oneof(
  fc.record({ view: fc.constantFrom(...CHART_VIEWS) }),
  fc.record({ pareto: fc.boolean() }),
  fc.record({ metric: fc.constantFrom(...METRICS), on: fc.boolean() }),
)

type Change = typeof change extends fc.Arbitrary<infer T> ? T : never

function apply(current: GraphChoices, next: Change): GraphChoices {
  return "metric" in next
    ? { ...current, log: { ...current.log, [next.metric]: next.on } }
    : { ...current, ...next }
}

const action = fc.oneof(
  { arbitrary: fc.record({ graph: fc.constantFrom(...TABS, null), change }), weight: 6 },
  { arbitrary: fc.constant("forget every graph" as const), weight: 1 },
)

it.prop([fc.array(action, { maxLength: 10 })], { numRuns: 40 })(
  "keeps each graph's choices apart in one cookie, saves none for a chart no tab describes, and deletes the cookie once no graph has a choice",
  async (actions) => {
    await saveGraphChoices({})
    store.cookies.clear()
    const hooks = Object.fromEntries(
      [...TABS, null].map((graph) => [String(graph), renderHook(() => useGraphChoices({}, graph))]),
    )
    let saved: SavedGraphChoices = {}

    try {
      for (const next of actions) {
        if (next === "forget every graph") {
          await act(() => saveGraphChoices({}))
          saved = {}
        } else {
          const { graph, change: edit } = next
          await act(async () => {
            hooks[String(graph)].result.current[1]((current) => apply(current, edit))
          })
          if (graph != null) saved = { ...saved, [graph]: apply(saved[graph] ?? {}, edit) }
        }

        for (const graph of TABS) expect(hooks[graph].result.current[0]).toEqual(saved[graph] ?? {})
        expect(hooks.null.result.current[0]).toEqual({})
        expect([...store.cookies.keys()]).toEqual(
          Object.keys(saved).length === 0 ? [] : [GRAPH_CHOICES_COOKIE],
        )
        expect(parseSavedGraphChoices(store.decoded(GRAPH_CHOICES_COOKIE))).toEqual(saved)
      }
    } finally {
      for (const hook of Object.values(hooks)) hook.unmount()
    }
  },
)
