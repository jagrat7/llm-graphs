import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import { DAY_MS, STAMPS_CHECK_INTERVAL_MS, USAGE_WINDOW_DAYS } from "#/packages/contracts"

import { MemoryStore, SourceCache, useSourceCache } from "../cache/cache"
import { CountingStore } from "../cache/counting-store"
import { seededStore, service, start } from "../model-aggregator/fixture-service"
import { UsageService, type UsageCatalog, type UsageSource, type UsageSourceName } from "."
import type { UsageBoard } from "./usage.types"

type Ranking = {
  days: Array<string>
  models: Array<{ slug: string; name: string; maker: string | null; share: number }>
}

/** A source shaped like the real ones: one request for a ranking, one daily token-share board. */
class RankingSource implements UsageSource<Ranking> {
  readonly kind = "api"
  readonly refreshWindowMs = DAY_MS
  readonly cacheKey: string
  readonly attribution?: (asOf: string) => string

  constructor(
    readonly name: UsageSourceName,
    readonly displayName: string,
    readonly href: string,
    credit?: string,
  ) {
    this.cacheKey = `llm-scores:test-usage:${name}`
    if (credit != null) this.attribution = (asOf) => `${credit}, as of ${asOf}`
  }

  async fetchPayload() {
    const response = await fetch(`${this.href}/ranking.json`)
    if (!response.ok) throw new Error(`${this.displayName} returned ${response.status}`)
    const ranking: Ranking = await response.json()
    return ranking
  }

  boards({ days, models }: Ranking): Array<UsageBoard> {
    return [
      {
        source: this.name,
        kind: "api",
        category: null,
        unit: "tokenShare",
        cadence: "day",
        days,
        window: { from: days.at(-USAGE_WINDOW_DAYS)!, to: days.at(-1)! },
        asOf: days.at(-1)!,
        rows: models.map((model) => ({
          id: model.slug,
          name: model.name,
          maker: model.maker,
          value: model.share,
          series: days.map(() => model.share),
        })),
      },
    ]
  }
}

const DAYS = Array.from({ length: 2 * USAGE_WINDOW_DAYS }, (_, day) =>
  new Date(Date.UTC(2026, 10, 20 + day)).toISOString().slice(0, 10),
)

/** What each source's site answers; a URL missing here fails as a server error. */
const site = new Map<string, Ranking>()
const requested: Array<string> = []

const openRouter = new RankingSource(
  "openRouter",
  "OpenRouter",
  "https://usage.test/openrouter",
  "Source: OpenRouter",
)
const vercel = new RankingSource("vercel", "Vercel", "https://usage.test/vercel")
const offline = new RankingSource("huggingFace", "Hugging Face", "https://usage.test/hugging-face")

let catalog: UsageCatalog

beforeAll(async () => {
  vi.spyOn(console, "info").mockImplementation(() => {})
  const clock = { now: start }
  const { entries, logos } = await service(await seededStore(clock), clock).getSnapshot()
  catalog = { entries, logos }
})

beforeEach(() => {
  site.clear()
  requested.length = 0
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input)
    requested.push(url)
    const ranking = site.get(url)
    return ranking ? Response.json(ranking) : new Response("", { status: 503 })
  })
  vi.spyOn(console, "warn").mockImplementation(() => {})
  useSourceCache(new SourceCache(new MemoryStore(), () => Date.parse("2026-12-04T00:00:00Z")))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  useSourceCache(undefined)
})

describe("UsageService.view", () => {
  it("names rows after the app's models and averages two sources' shares into one board", async () => {
    site.set("https://usage.test/openrouter/ranking.json", {
      days: DAYS,
      models: [
        {
          slug: "anthropic/claude-sonnet-5.5",
          name: "Claude Sonnet 5.5",
          maker: "anthropic",
          share: 30,
        },
        { slug: "openai/gpt-6-luna", name: "GPT-6 Luna", maker: "openai", share: 18 },
        { slug: "zoo/quokka-2-mini", name: "Quokka 2 Mini", maker: null, share: 4 },
      ],
    })
    site.set("https://usage.test/vercel/ranking.json", {
      days: DAYS,
      models: [
        { slug: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", maker: null, share: 10 },
        { slug: "kimi-k3", name: "Kimi K3", maker: null, share: 8 },
      ],
    })

    const view = await UsageService.view({ catalog, sources: [openRouter, vercel] })

    const all = view.boards.find((board) => board.source === "all")
    expect(all?.sources).toEqual(["openRouter", "vercel"])
    expect(all?.rows.map((row) => [row.model, row.name, row.value])).toEqual([
      ["claude-sonnet-5-5", "Claude Sonnet 5.5", 20],
      ["gpt-6-luna", "GPT-6 Luna", 18],
      ["kimi-k3", "Kimi K3", 8],
      ["quokka-2-mini", "Quokka 2 Mini", 4],
    ])
    expect(all?.rows[0].bySource).toEqual({ openRouter: 30, vercel: 10 })
    expect(all?.rows[0].change).toBe(0)

    const sonnet = view.models.find((model) => model.id === "claude-sonnet-5-5")
    expect(sonnet?.vendor).toBe("anthropic")
    expect(sonnet?.logo).toBe(catalog.logos.anthropic)
    expect(view.models.find((model) => model.id === "quokka-2-mini")?.vendor).toBeNull()

    expect(view.sources.map((source) => [source.name, source.attribution])).toEqual([
      ["openRouter", `Source: OpenRouter, as of ${DAYS.at(-1)}`],
      ["vercel", null],
    ])
  })

  it("reads each source once, and leaves out a source that can't be reached", async () => {
    site.set("https://usage.test/openrouter/ranking.json", {
      days: DAYS,
      models: [{ slug: "kimi-k3", name: "Kimi K3", maker: null, share: 12 }],
    })

    const first = await UsageService.view({ catalog, sources: [openRouter, offline] })
    const second = await UsageService.view({ catalog, sources: [openRouter, offline] })

    expect(second).toEqual(first)
    expect(first.sources.map((source) => source.name)).toEqual(["openRouter"])
    expect(first.boards.map((board) => board.source)).toEqual(["openRouter"])
    expect(
      requested.filter((url) => url === "https://usage.test/openrouter/ranking.json"),
    ).toHaveLength(1)
  })
})

/** Like the mentions source: fills in the background, and its first fill hasn't finished. */
class FillingSource extends RankingSource {
  readonly fillsInBackground = true

  override fetchPayload() {
    return new Promise<Ranking>(() => {})
  }
}

describe("UsageService's Redis traffic", () => {
  it("reads only the stamps every few seconds, however many people load the page and whichever sources fail or are still filling", async () => {
    site.set("https://usage.test/openrouter/ranking.json", {
      days: DAYS,
      models: [{ slug: "kimi-k3", name: "Kimi K3", maker: null, share: 12 }],
    })
    const clock = { now: Date.parse("2026-12-04T00:00:00Z") }
    const store = new CountingStore()
    useSourceCache(new SourceCache(store, () => clock.now))
    const filling = new FillingSource("mentions", "Mentions", "https://usage.test/mentions")
    const sources = [openRouter, offline, filling]
    await UsageService.view({ catalog, sources })

    store.reset()
    requested.length = 0
    const views = 500
    const gapMs = 100
    for (let view = 0; view < views; view++) {
      clock.now += gapMs
      await UsageService.view({ catalog, sources })
    }

    const stampReads = Math.ceil((views * gapMs) / STAMPS_CHECK_INTERVAL_MS)
    expect(store.valueReads).toEqual([])
    expect(store.commands).toBeLessThanOrEqual(stampReads)
    expect(requested).toEqual([])
  })
})
