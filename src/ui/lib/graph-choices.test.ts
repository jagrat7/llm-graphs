// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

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
    const { GRAPH_CHOICES_COOKIE, parseSavedGraphChoices, useGraphChoices } = await load()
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

  it("drops tabs and choices this build doesn't know", async () => {
    const { parseSavedGraphChoices } = await load()

    expect(
      parseSavedGraphChoices(
        JSON.stringify({
          coding: { view: "pie", log: { cost: true, bogus: true, score: "yes" }, pareto: 1 },
          gone: { view: "bars" },
          image: { view: "scatter", pareto: false },
          video: { view: "pie" },
        }),
      ),
    ).toEqual({ coding: { log: { cost: true } }, image: { view: "scatter", pareto: false } })
    expect(parseSavedGraphChoices(JSON.stringify(["bars"]))).toEqual({})
    expect(parseSavedGraphChoices("not json")).toEqual({})
    expect(parseSavedGraphChoices(undefined)).toEqual({})
  })
})
