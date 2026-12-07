// @vitest-environment jsdom
import { fc, it } from "@fast-check/vitest"
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, vi } from "vitest"

import type { GraphChoices, SavedGraphChoices } from "#/ui/lib/graph-choices"

import { CATEGORY_GRAPHS } from "#/ui/lib/category-graphs"
import { CHART_VIEWS, isChartView } from "#/ui/lib/chart-views"
import { parseSavedGraphChoices } from "#/ui/lib/graph-choices"
import { isMetric, METRICS } from "#/ui/lib/metrics"

/** jsdom has no Cookie Store API, so stand in a map that fires the same change events. */
class FakeCookieStore extends EventTarget {
  cookies = new Map<string, string>()

  async set({ name, value }: { name: string; value: string }) {
    this.cookies.set(name, value)
    this.dispatchEvent(
      Object.assign(new Event("change"), { changed: [{ name, value }], deleted: [] }),
    )
  }

  async delete({ name }: { name: string }) {
    this.cookies.delete(name)
    this.dispatchEvent(Object.assign(new Event("change"), { changed: [], deleted: [{ name }] }))
  }
}

let store: FakeCookieStore

beforeEach(() => {
  store = new FakeCookieStore()
  vi.stubGlobal("cookieStore", store)
  // The module keeps this tab's latest views, so each test starts from a fresh copy.
  vi.resetModules()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const load = () => import("#/ui/lib/graph-choices")

describe("graph choices", () => {
  it("keeps each graph's choices apart, in a single cookie", async () => {
    const { GRAPH_CHOICES_COOKIE, useGraphChoices } = await load()
    const coding = renderHook(() => useGraphChoices({}, "coding"))
    const speed = renderHook(() => useGraphChoices({}, "speed"))

    act(() => coding.result.current[1]((current) => ({ ...current, view: "bars" })))
    act(() => coding.result.current[1]((current) => ({ ...current, log: { cost: true } })))
    act(() => speed.result.current[1]((current) => ({ ...current, pareto: true })))

    expect(coding.result.current[0]).toEqual({ view: "bars", log: { cost: true } })
    expect(speed.result.current[0]).toEqual({ pareto: true })
    expect(store.cookies.size).toBe(1)
    expect(
      parseSavedGraphChoices(decodeURIComponent(store.cookies.get(GRAPH_CHOICES_COOKIE)!)),
    ).toEqual({ coding: { view: "bars", log: { cost: true } }, speed: { pareto: true } })
  })

  it("saves nothing for a chart no graph tab describes", async () => {
    const { useGraphChoices } = await load()
    const { result } = renderHook(() => useGraphChoices({}, null))

    act(() => result.current[1]((current) => ({ ...current, view: "bars" })))

    expect(result.current[0]).toEqual({})
    expect(store.cookies.size).toBe(0)
  })

  it("deletes the cookie once no graph has a choice", async () => {
    const { GRAPH_CHOICES_COOKIE, saveGraphChoices } = await load()

    await act(() => saveGraphChoices({ coding: { view: "bars" } }))
    await act(() => saveGraphChoices({}))

    expect(store.cookies.has(GRAPH_CHOICES_COOKIE)).toBe(false)
  })
})

const TABS = CATEGORY_GRAPHS.map((graph) => graph.key)

const choicesArbitrary: fc.Arbitrary<GraphChoices> = fc
  .record(
    {
      view: fc.constantFrom(...CHART_VIEWS),
      log: fc.dictionary(fc.constantFrom(...METRICS), fc.boolean(), { minKeys: 1 }),
      pareto: fc.boolean(),
    },
    { requiredKeys: [] },
  )
  .filter((choices) => Object.keys(choices).length > 0)

const savedArbitrary: fc.Arbitrary<SavedGraphChoices> = fc.dictionary(
  fc.constantFrom(...TABS),
  choicesArbitrary,
)

/** Keys this build doesn't know, for tabs, choices and metrics alike. */
const unknownKey = fc
  .string()
  .filter(
    (key) =>
      !isMetric(key) &&
      !TABS.some((tab) => tab === key) &&
      !["view", "log", "pareto"].includes(key),
  )

/** Noise of every shape a stored value might carry: values of the wrong type and unknown keys. */
const noise = fc.record({
  tabs: fc.dictionary(unknownKey, fc.jsonValue()),
  fields: fc.dictionary(unknownKey, fc.jsonValue()),
  metrics: fc.dictionary(unknownKey, fc.jsonValue()),
  wrong: fc.record({
    view: fc.oneof(fc.string(), fc.integer()).filter((view) => !isChartView(view)),
    pareto: fc.oneof(fc.string(), fc.integer(), fc.constant(null)),
    log: fc.dictionary(fc.constantFrom(...METRICS), fc.oneof(fc.string(), fc.integer())),
  }),
})

type Noise = typeof noise extends fc.Arbitrary<infer T> ? T : never

function withNoise(saved: SavedGraphChoices, { tabs, fields, metrics, wrong }: Noise) {
  const noisy = Object.fromEntries(
    TABS.map((tab) => {
      const choices: GraphChoices | undefined = saved[tab]

      return [
        tab,
        {
          ...fields,
          view: choices?.view ?? wrong.view,
          pareto: choices?.pareto ?? wrong.pareto,
          log: { ...wrong.log, ...metrics, ...choices?.log },
        },
      ]
    }),
  )

  return { ...tabs, ...noisy }
}

describe("saved graph choices", () => {
  it.prop([savedArbitrary])("read back as they were saved", (saved) => {
    const cookie = encodeURIComponent(JSON.stringify(saved))

    expect(parseSavedGraphChoices(decodeURIComponent(cookie))).toEqual(saved)
  })

  it.prop([savedArbitrary, noise])(
    "keep every choice this build knows and drop the tabs, choices and metrics it doesn't",
    (saved, junk) => {
      expect(parseSavedGraphChoices(JSON.stringify(withNoise(saved, junk)))).toEqual(saved)
    },
  )

  it.prop([fc.oneof(fc.string(), fc.json(), fc.constant(undefined))])(
    "read any cookie as valid choices for known tabs, and read their own output back unchanged",
    (cookie) => {
      const parsed = parseSavedGraphChoices(cookie)

      for (const [tab, choices] of Object.entries(parsed)) {
        expect(TABS).toContain(tab)
        expect(Object.keys(choices).length).toBeGreaterThan(0)
        if (choices.view !== undefined) expect(CHART_VIEWS).toContain(choices.view)
        if (choices.pareto !== undefined) expect(typeof choices.pareto).toBe("boolean")
        for (const [metric, on] of Object.entries(choices.log ?? {})) {
          expect(METRICS).toContain(metric)
          expect(typeof on).toBe("boolean")
        }
      }
      expect(parseSavedGraphChoices(JSON.stringify(parsed))).toEqual(parsed)
    },
  )
})
