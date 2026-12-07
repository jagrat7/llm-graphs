// @vitest-environment jsdom
import { fc, it } from "@fast-check/vitest"
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, vi } from "vitest"

import { isPickedModels, parsePickedModels } from "#/ui/lib/picked-models"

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
  // The module keeps this tab's latest picks, so each test starts from a fresh copy.
  vi.resetModules()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const load = () => import("#/ui/lib/picked-models")

describe("picked models", () => {
  it("forgets picks on reset", async () => {
    const { PICKED_MODELS_COOKIE, savePickedModels, usePickedModels } = await load()
    const { result } = renderHook(() => usePickedModels(["alpha"]))

    await act(() => savePickedModels(["gamma"]))
    await act(() => savePickedModels(null))

    expect(result.current).toBeNull()
    expect(store.cookies.has(PICKED_MODELS_COOKIE)).toBe(false)
  })

  it("follows picks changed in another tab", async () => {
    const { PICKED_MODELS_COOKIE, usePickedModels } = await load()
    const { result } = renderHook(() => usePickedModels(null))

    await act(() =>
      store.set({ name: PICKED_MODELS_COOKIE, value: encodeURIComponent('["delta"]') }),
    )
    expect(result.current).toEqual(["delta"])

    await act(() => store.delete({ name: PICKED_MODELS_COOKIE }))
    expect(result.current).toBeNull()
  })

  it("keeps the same picks object when its own save echoes back", async () => {
    const { savePickedModels, usePickedModels } = await load()
    let renders = 0
    const { result } = renderHook(() => {
      renders += 1
      return usePickedModels(null)
    })

    await act(() => savePickedModels(["epsilon"]))

    expect(result.current).toEqual(["epsilon"])
    expect(renders).toBe(2)
  })
})

describe("the picked models cookie", () => {
  const picks = fc.option(fc.array(fc.string()), { nil: null })

  it.prop([picks])("reads back the picks it saved, in order and with any repeats", (saved) => {
    const cookie = encodeURIComponent(JSON.stringify(saved))

    expect(parsePickedModels(decodeURIComponent(cookie))).toEqual(saved)
  })

  it.prop([fc.jsonValue()])("reads a value that is not a list of ids as never picked", (value) => {
    fc.pre(!isPickedModels(value))

    expect(parsePickedModels(JSON.stringify(value))).toBeNull()
  })

  it.prop([fc.option(fc.string(), { nil: undefined })])(
    "reads any cookie as either a list of ids or never picked",
    (cookie) => {
      expect(isPickedModels(parsePickedModels(cookie))).toBe(true)
    },
  )
})
