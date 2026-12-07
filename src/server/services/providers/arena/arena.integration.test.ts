import { readFile } from "node:fs/promises"
import { afterEach, describe, expect, it, vi } from "vitest"

import { MemoryStore, SOURCE_STAMPS_KEY, SourceCache } from "../../cache/cache"
import arenaFixture from "../../model-aggregator/fixtures/arena.json"
import { ProvidersService } from ".."

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("refreshing Arena from its official dataset", () => {
  it("stores and stamps the overall board the published parquet holds", async () => {
    const parquet = await readFile(new URL("./fixtures/latest.parquet", import.meta.url))
    const upstream = vi.fn(async () => new Response(parquet))
    vi.stubGlobal("fetch", upstream)
    const now = Date.parse(arenaFixture.fetchedAt)
    const store = new MemoryStore(() => now)
    const cache = new SourceCache(store, () => now)
    const { arena } = ProvidersService.metricSources

    await cache.refreshNow(arena)
    const stored = await cache.read(arena)

    expect(stored?.payload).toEqual(arenaFixture.payload)
    expect((await store.getHash(SOURCE_STAMPS_KEY))?.[arena.cacheKey]).toBe(stored?.fetchedAt)
    expect(upstream).toHaveBeenCalledOnce()
    expect(upstream).toHaveBeenCalledWith(
      "https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset/resolve/main/text_style_control/latest-00000-of-00001.parquet",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    )
  })
})
