import { fc, it } from "@fast-check/vitest"
import { afterEach, describe, expect, vi } from "vitest"

import { fetchOk } from "./utils"

describe("fetchOk", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.prop([fc.integer({ min: 200, max: 599 }), fc.stringMatching(/^[A-Za-z][\w .]{0,20}$/)])(
    "answers a 2xx response and refuses any other, naming the source and the status",
    async (status, label) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response(null, { status })),
      )
      const request = fetchOk(label, "https://example.test/data", { timeoutMs: 1_000 })

      if (status < 300) expect((await request).status).toBe(status)
      else await expect(request).rejects.toThrow(`${label} returned ${status}`)
    },
  )
})
