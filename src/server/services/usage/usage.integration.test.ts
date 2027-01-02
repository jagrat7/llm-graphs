import { fc, it } from "@fast-check/vitest"
import { afterEach, beforeAll, beforeEach, describe, expect, vi } from "vitest"

import {
  COLD_FAILURE_RETRY_MS,
  DAY_MS,
  HOUR_MS,
  sourceCacheKey,
  STAMPS_CHECK_INTERVAL_MS,
  USAGE_WINDOW_DAYS,
} from "#/packages/contracts"

import { MemoryStore, SourceCache, useSourceCache } from "../cache/cache"
import { CountingStore } from "../cache/counting-store"
import { seededStore, service, start } from "../model-aggregator/fixture-service"
import { UsageService, type UsageCatalog, type UsageSource, type UsageSourceName } from "."
import { T3CodeUsage } from "./t3-code/t3-code"
import type { UsageBoard } from "./usage.types"
import { VercelUsage } from "./vercel/vercel"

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
    this.cacheKey = sourceCacheKey(`test-usage${new URL(href).pathname}`)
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
const site = new Map<string, unknown>()
const requested: Array<string> = []

const openRouter = new RankingSource(
  "openRouter",
  "OpenRouter",
  "https://usage.test/openrouter",
  "Source: OpenRouter",
)
const vercel = new RankingSource("vercel", "Vercel", "https://usage.test/vercel")
const offline = new RankingSource("vercel", "Offline", "https://usage.test/offline")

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
    expect(view.logos.anthropic).toBe(catalog.logos.anthropic)
    expect(view.models.find((model) => model.id === "quokka-2-mini")?.vendor).toBeNull()

    expect(view.sources.map((source) => [source.name, source.attribution])).toEqual([
      ["openRouter", `Source: OpenRouter, as of ${DAYS.at(-1)}`],
      ["vercel", null],
    ])
  })

  it("reads each source once, and leaves out a source that can't be reached but keeps the combined board", async () => {
    site.set("https://usage.test/openrouter/ranking.json", {
      days: DAYS,
      models: [{ slug: "kimi-k3", name: "Kimi K3", maker: null, share: 12 }],
    })

    const first = await UsageService.view({ catalog, sources: [openRouter, offline] })
    const second = await UsageService.view({ catalog, sources: [openRouter, offline] })

    expect(second).toEqual(first)
    expect(first.sources.map((source) => source.name)).toEqual(["openRouter"])
    expect(first.boards.map((board) => board.source)).toEqual(["all", "openRouter"])
    expect(
      requested.filter((url) => url === "https://usage.test/openrouter/ranking.json"),
    ).toHaveLength(1)
  })

  it("is built once while its sources stay the same, and again when one changes", async () => {
    const url = "https://usage.test/openrouter/ranking.json"
    const publish = (share: number) =>
      site.set(url, {
        days: DAYS,
        models: [{ slug: "kimi-k3", name: "Kimi K3", maker: null, share }],
      })
    const clock = { now: Date.parse("2026-12-04T00:00:00Z") }
    useSourceCache(new SourceCache(new MemoryStore(() => clock.now), () => clock.now))
    const request = { catalog, sources: [openRouter] }
    publish(12)
    const first = await UsageService.view(request)
    expect(await UsageService.view(request)).toBe(first)

    publish(20)
    clock.now += openRouter.refreshWindowMs + 1
    await vi.waitFor(async () => {
      expect((await UsageService.view(request)).boards[0].rows[0].value).toBe(20)
    })
  })
})

describe("UsageService.board", () => {
  it("answers every board the index names, and null for one it doesn't", async () => {
    for (const source of ["openrouter", "vercel"]) {
      site.set(`https://usage.test/${source}/ranking.json`, {
        days: DAYS,
        models: [{ slug: "kimi-k3", name: "Kimi K3", maker: null, share: 12 }],
      })
    }
    const request = { catalog, sources: [openRouter, vercel] }

    const { boards } = await UsageService.view(request)
    const index = await UsageService.index(request)

    expect(
      await Promise.all(index.boards.map((key) => UsageService.board({ ...request, key }))),
    ).toEqual(boards)
    expect(
      await UsageService.board({
        ...request,
        key: { source: "openRouter", kind: "api", category: "video" },
      }),
    ).toBeNull()
  })

  it("returns Vercel text metrics together and keeps combined usage denominated in tokens", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-04T12:00:00Z"))
    const endpoint = "https://vercel.com/api/ai/leaderboard-export?format=json&dataset=models"
    const url = (modality: string) =>
      `${endpoint}&modality=${modality}&from=2026-10-04&to=2026-12-03`
    site.set(url("text"), {
      rows: DAYS.flatMap((date) => [
        { date, name: "Kimi K3", metric: "tokens", share_percent: 12 },
        { date, name: "Kimi K3", metric: "requests", share_percent: 30 },
        ...(date === DAYS.at(-1)
          ? [{ date, name: "Other", metric: "spend", share_percent: 100 }]
          : [{ date, name: "Kimi K3", metric: "spend", share_percent: 70 }]),
      ]).concat({ date: "2026-12-04", name: "Kimi K3", metric: "tokens", share_percent: 90 }),
    })
    site.set(url("image"), { rows: [] })
    site.set(url("video"), { rows: [] })

    const request = { catalog, sources: [new VercelUsage()] }
    const key = { source: "vercel", kind: "api", category: null } as const
    const index = await UsageService.index(request)
    expect(index.boards).toEqual([{ ...key, source: "all" }, key])
    expect(index.sources[0].attribution).toBe("Vercel AI Gateway, CC BY 4.0")
    const tokenBoard = await UsageService.board({ ...request, key })
    expect(tokenBoard).toMatchObject({
      unit: "tokenShare",
      window: { from: DAYS.at(-USAGE_WINDOW_DAYS), to: DAYS.at(-1) },
      rows: [{ value: 12 }],
      alternatives: [
        { unit: "requestShare", rows: [{ value: 30, change: 0 }] },
        { unit: "spendShare", rows: [{ value: 60, change: null }] },
      ],
    })
    expect(tokenBoard?.alternatives?.[1].rows[0].series?.at(-1)).toBeNull()
    const combined = await UsageService.board({ ...request, key: { ...key, source: "all" } })
    expect(combined).toMatchObject({ unit: "tokenShare", rows: [{ value: 12 }] })
    expect(requested).toEqual([url("text"), url("image"), url("video")])
  })
})

describe("T3 Code's turns", () => {
  const url = "https://mypriors.com/api/v1/benchmarks/t3-usage-share"
  const publish = (share: number) =>
    site.set(url, {
      description: "Made-up shares of turns (2026-11-04 to 2026-12-03).",
      unit: "percent",
      updated: "2026-12-04",
      scores: [
        { model: "quokka-2-mini", name: "Quokka 2 Mini", score: 11 },
        { model: "claude-sonnet-5.5", name: "Sonnet 5.5", score: share },
      ],
    })
  const key = { source: "t3Code", kind: "api", category: null } as const

  it("ranks the app's models by share and stays out of the combined token board", async () => {
    publish(44)
    site.set("https://usage.test/openrouter/ranking.json", {
      days: DAYS,
      models: [{ slug: "kimi-k3", name: "Kimi K3", maker: null, share: 12 }],
    })
    const request = { catalog, sources: [openRouter, new T3CodeUsage()] }

    const board = await UsageService.board({ ...request, key })
    const all = await UsageService.board({ ...request, key: { ...key, source: "all" } })

    expect(board?.rows.map((row) => [row.rank, row.model, row.value, row.change])).toEqual([
      [1, "claude-sonnet-5-5", 44, null],
      [2, "quokka-2-mini", 11, null],
    ])
    expect(all?.sources).toEqual(["openRouter"])
    expect(all?.rows.map((row) => row.model)).toEqual(["kimi-k3"])
  })

  it("keeps the last good copy when a refresh fails, then takes the next good one", async () => {
    const clock = { now: Date.parse("2026-12-04T00:00:00Z") }
    useSourceCache(new SourceCache(new MemoryStore(() => clock.now), () => clock.now))
    const t3Code = new T3CodeUsage()
    const request = { catalog, sources: [t3Code] }
    const topShare = async () => (await UsageService.board({ ...request, key }))?.rows[0].value
    publish(44)
    expect(await topShare()).toBe(44)

    site.delete(url)
    clock.now += t3Code.refreshWindowMs + 1
    expect(await topShare()).toBe(44)
    await vi.waitFor(() => expect(requested).toHaveLength(2))
    clock.now += COLD_FAILURE_RETRY_MS
    expect(await topShare()).toBe(44)

    publish(55)
    clock.now += t3Code.refreshWindowMs + 1
    await vi.waitFor(async () => expect(await topShare()).toBe(55))
  })
})

/** Like the mentions source: fills in the background, and its first fill hasn't finished. */
class FillingSource extends RankingSource {
  readonly fillsInBackground = true

  override fetchPayload() {
    return new Promise<Ranking>(() => {})
  }
}

const gap = fc.constantFrom(
  0,
  1,
  STAMPS_CHECK_INTERVAL_MS - 1,
  STAMPS_CHECK_INTERVAL_MS,
  STAMPS_CHECK_INTERVAL_MS + 1,
  COLD_FAILURE_RETRY_MS - 1,
  COLD_FAILURE_RETRY_MS,
  HOUR_MS,
)

describe("UsageService's Redis traffic", () => {
  // Before 22b7ac2 a source with nothing stored whose fetch failed cost a read, a lock and an
  // unlock on every page view.
  it.prop([fc.array(gap, { minLength: 1, maxLength: 20 })], { numRuns: 25 })(
    "costs nothing within the check interval and one stamps read after it, plus a lock and unlock when a failing source is retried once a minute",
    async (gaps) => {
      site.set("https://usage.test/openrouter/ranking.json", {
        days: DAYS,
        models: [{ slug: "kimi-k3", name: "Kimi K3", maker: null, share: 12 }],
      })
      const clock = { now: Date.parse("2026-12-04T00:00:00Z") }
      const store = new CountingStore(() => clock.now)
      useSourceCache(new SourceCache(store, () => clock.now))
      const filling = new FillingSource("bluesky", "Bluesky", "https://usage.test/bluesky")
      const sources = [openRouter, offline, filling]
      await UsageService.view({ catalog, sources })
      let checkedAt = clock.now
      let retriedAt = clock.now
      store.reset()
      requested.length = 0

      for (const wait of gaps) {
        clock.now += wait
        const before = { commands: store.commands, requests: requested.length }
        const stale = clock.now - checkedAt >= STAMPS_CHECK_INTERVAL_MS
        const retry = clock.now - retriedAt >= COLD_FAILURE_RETRY_MS

        await UsageService.view({ catalog, sources })

        expect(store.commands - before.commands).toBe((stale ? 1 : 0) + (retry ? 2 : 0))
        expect(requested.length - before.requests).toBe(retry ? 1 : 0)
        if (stale) checkedAt = clock.now
        if (retry) retriedAt = clock.now
      }
      expect(store.valueReads).toEqual([])
    },
  )
})
