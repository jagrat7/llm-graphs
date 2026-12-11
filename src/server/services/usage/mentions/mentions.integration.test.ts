import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import { SOURCE_STAMPS_KEY } from "#/packages/contracts"

import { MemoryStore, SourceCache, useSourceCache } from "../../cache/cache"
import { seededStore, service, start } from "../../model-aggregator/fixture-service"
import { ModelsDevProvider } from "../../providers/models-dev/models-dev"
import { UsageService, type UsageCatalog } from ".."
import { BlueskyMentions, HackerNewsMentions } from "./mentions"

const NOW = "2026-12-10T15:00:00Z"

let catalog: UsageCatalog
let named: Array<{ id: string; name: string; vendor: string | null }>

beforeAll(async () => {
  vi.spyOn(console, "info").mockImplementation(() => {})
  const clock = { now: start }
  const { entries, logos } = await service(await seededStore(clock), clock).getSnapshot()
  catalog = { entries, logos }
  named = entries.filter((entry) => /\d/.test(entry.name) && /[\s-]/.test(entry.name)).slice(0, 2)
})

/** Counts by searched phrase, per site. A phrase with none answers 500. */
async function searchOver(
  models: ReadonlyArray<{ id: string; name: string }>,
  bluesky: Record<string, number>,
  hackerNews: Record<string, number>,
) {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(NOW) })
  const store = new MemoryStore()
  const { cacheKey } = new ModelsDevProvider()
  const rows = models.map((model) => ({ ...model, release_date: "2026-06-01", family: null }))
  const copy = { fetchedAt: NOW, payload: { rows, dropped: [] } }
  await store.setWithHashField(cacheKey, copy, SOURCE_STAMPS_KEY, cacheKey, NOW)
  useSourceCache(new SourceCache(store))

  const asked: Array<URL> = []
  vi.stubGlobal("fetch", async (input: string) => {
    const url = new URL(input)
    asked.push(url)
    const onBluesky = url.host === "api.bsky.app"
    const phrase = (url.searchParams.get(onBluesky ? "q" : "query") ?? "").toLowerCase()
    const count = (onBluesky ? bluesky : hackerNews)[phrase.slice(1, -1)]
    if (count == null) return new Response(null, { status: 500 })
    return Response.json(onBluesky ? { hitsTotal: count } : { nbHits: count })
  })
  return asked
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  useSourceCache(undefined)
})

describe("the mentions sources", () => {
  it("count each site's exact-phrase posts over last week, Hacker News's net of point releases", async () => {
    const filler = ["Filler 1.0", "Filler 2.0", "Filler 3.0", "Filler 4.0"]
    const none = Object.fromEntries(filler.map((name) => [name.toLowerCase(), 0]))
    const asked = await searchOver(
      [
        { id: "lab/opus-5", name: "Claude Opus 5" },
        { id: "lab/opus-5-5", name: "Claude Opus 5.5" },
        { id: "lab/broken", name: "Broken 1.0" },
        { id: "lab/o3", name: "o3" },
        ...filler.map((name, index) => ({ id: `lab/filler-${index}`, name })),
      ],
      { "claude opus 5": 25, "claude opus 5.5": 301, ...none },
      { "claude opus 5": 23, "claude opus 5.5": 21, ...none },
    )

    const bluesky = await new BlueskyMentions().fetchPayload()
    const hackerNews = await new HackerNewsMentions().fetchPayload()

    expect(bluesky.rows.map((row) => [row.name, row.count])).toEqual([
      ["Claude Opus 5", 25],
      ["Claude Opus 5.5", 301],
    ])
    // Algolia's 23 for "Claude Opus 5" take in the 21 for 5.5.
    expect(hackerNews.rows.map((row) => [row.name, row.count])).toEqual([
      ["Claude Opus 5", 2],
      ["Claude Opus 5.5", 21],
    ])
    expect([bluesky.from, bluesky.to]).toEqual(["2026-12-03", "2026-12-09"])
    expect(bluesky.dropped).toEqual([{ id: "lab/broken", reason: "Bluesky returned 500" }])
    expect(hackerNews.dropped).toEqual([{ id: "lab/broken", reason: "Hacker News returned 500" }])
    const [blueskyUrl, hackerNewsUrl] = ["api.bsky.app", "hn.algolia.com"].map((host) =>
      asked.find((url) => url.host === host),
    )
    expect(blueskyUrl?.searchParams.get("q")).toMatch(/^".+"$/)
    expect(blueskyUrl?.searchParams.get("since")).toBe("2026-12-03T00:00:00.000Z")
    expect(blueskyUrl?.searchParams.get("until")).toBe("2026-12-10T00:00:00.000Z")
    expect(hackerNewsUrl?.searchParams.get("numericFilters")).toBe(
      "created_at_i>=1796256000,created_at_i<1796860800",
    )
    expect(asked.some((url) => url.search.includes("o3"))).toBe(false)
  })

  it("fail a site's refresh when more than a fifth of the models can't be searched there", async () => {
    await searchOver(
      [
        { id: "lab/a", name: "Broken 1.0" },
        { id: "lab/b", name: "Broken 2.0" },
        { id: "lab/c", name: "Sound 1.0" },
      ],
      { "sound 1.0": 1 },
      { "sound 1.0": 1, "broken 1.0": 1, "broken 2.0": 1 },
    )

    await expect(new BlueskyMentions().fetchPayload()).rejects.toThrow("couldn't search")
    await expect(new HackerNewsMentions().fetchPayload()).resolves.toMatchObject({ dropped: [] })
  })

  it("are left off the page until their searches finish, then rank the app's models by each site's posts and by both together", async () => {
    const [first, second] = named
    await searchOver(
      named.map((entry, index) => ({
        id: `${entry.vendor ?? "lab"}/model-${index}`,
        name: entry.name,
      })),
      { [first.name.toLowerCase()]: 40, [second.name.toLowerCase()]: 90 },
      { [first.name.toLowerCase()]: 5, [second.name.toLowerCase()]: 0 },
    )
    const sources = [new BlueskyMentions(), new HackerNewsMentions()]

    const cold = await UsageService.view({ catalog, sources })
    expect(cold.boards).toEqual([])

    await vi.waitFor(async () => {
      const view = await UsageService.view({ catalog, sources })
      expect(view.boards).toHaveLength(3)
    })

    const view = await UsageService.view({ catalog, sources })
    const bySource = (source: string) => view.boards.find((board) => board.source === source)!
    expect(bySource("all")).toMatchObject({
      kind: "mentions",
      unit: "posts",
      sources: ["bluesky", "hackerNews"],
    })
    expect(bySource("all").rows.map((row) => [row.model, row.value, row.bySource])).toEqual([
      [second.id, 90, { bluesky: 90 }],
      [first.id, 45, { bluesky: 40, hackerNews: 5 }],
    ])
    expect(bySource("bluesky").rows.map((row) => [row.model, row.value])).toEqual([
      [second.id, 90],
      [first.id, 40],
    ])
    expect(bySource("hackerNews").rows.map((row) => [row.model, row.value])).toEqual([
      [first.id, 5],
    ])
    expect(bySource("all").rows[0].change).toBeNull()
    expect(view.sources.map((source) => [source.name, source.kind])).toEqual([
      ["bluesky", "mentions"],
      ["hackerNews", "mentions"],
    ])
  })
})
