// @vitest-environment jsdom
import { fc, it } from "@fast-check/vitest"
import { act, renderHook } from "@testing-library/react"
import { afterAll, beforeAll, expect, vi } from "vitest"

import type { PickedModels } from "#/ui/lib/picked-models"

import { FakeCookieStore } from "#/ui/lib/fake-cookie-store"
import { parsePickedModels, savePickedModels, usePickedModels } from "#/ui/lib/picked-models"
import { PICKED_MODELS_COOKIE } from "#/packages/contracts"

const store = new FakeCookieStore()

beforeAll(() => {
  vi.stubGlobal("cookieStore", store)
})

afterAll(() => {
  vi.unstubAllGlobals()
})

const picks = fc.option(fc.array(fc.constantFrom("alpha", "beta", "gamma"), { maxLength: 3 }), {
  nil: null,
})

/** A save in this tab, or the cookie set or cleared from another tab. */
const action = fc.record({ from: fc.constantFrom("this tab", "another tab"), picks })

it.prop([fc.array(action, { maxLength: 8 })], { numRuns: 40 })(
  "shows the latest picks from any tab, keeps the cookie in step, and re-renders only when the picks change",
  async (actions) => {
    // Each run starts with this tab having forgotten its picks.
    await savePickedModels(null)
    store.cookies.clear()
    let renders = 0
    const { result, unmount } = renderHook(() => {
      renders += 1
      return usePickedModels(null)
    })
    let shown: PickedModels = null
    let expectedRenders = 1

    try {
      for (const { from, picks: next } of actions) {
        await act(async () => {
          if (from === "this tab") await savePickedModels(next)
          else if (next == null) await store.delete({ name: PICKED_MODELS_COOKIE })
          else
            await store.set({
              name: PICKED_MODELS_COOKIE,
              value: encodeURIComponent(JSON.stringify(next)),
            })
        })
        // Its own save echoing back from the cookie, or the same picks again, draws nothing new.
        if (JSON.stringify(next) !== JSON.stringify(shown)) expectedRenders += 1
        shown = next

        expect(result.current).toEqual(shown)
        expect(renders).toBe(expectedRenders)
        expect(parsePickedModels(store.decoded(PICKED_MODELS_COOKIE))).toEqual(shown)
        expect(store.cookies.has(PICKED_MODELS_COOKIE)).toBe(shown != null)
      }
    } finally {
      unmount()
    }
  },
)
