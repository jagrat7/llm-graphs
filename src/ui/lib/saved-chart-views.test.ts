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

const load = () => import("#/ui/lib/saved-chart-views")

describe("saved chart views", () => {
  it("keeps one view per graph tab in a single cookie", async () => {
    const { CHART_VIEWS_COOKIE, parseSavedChartViews, saveChartViews, useSavedChartViews } =
      await load()
    const { result } = renderHook(() => useSavedChartViews({}))

    await act(() => saveChartViews({ coding: "bars" }))
    await act(() => saveChartViews({ ...result.current, speed: "quadrant" }))

    expect(result.current).toEqual({ coding: "bars", speed: "quadrant" })
    expect(store.cookies.size).toBe(1)
    expect(
      parseSavedChartViews(decodeURIComponent(store.cookies.get(CHART_VIEWS_COOKIE)!)),
    ).toEqual({ coding: "bars", speed: "quadrant" })
  })

  it("deletes the cookie once no tab has a view", async () => {
    const { CHART_VIEWS_COOKIE, saveChartViews } = await load()

    await act(() => saveChartViews({ coding: "bars" }))
    await act(() => saveChartViews({}))

    expect(store.cookies.has(CHART_VIEWS_COOKIE)).toBe(false)
  })

  it("drops tabs and views this build doesn't know", async () => {
    const { parseSavedChartViews } = await load()

    expect(
      parseSavedChartViews(JSON.stringify({ coding: "pie", gone: "bars", image: "scatter" })),
    ).toEqual({ image: "scatter" })
    expect(parseSavedChartViews(JSON.stringify(["bars"]))).toEqual({})
    expect(parseSavedChartViews("not json")).toEqual({})
    expect(parseSavedChartViews(undefined)).toEqual({})
  })
})
