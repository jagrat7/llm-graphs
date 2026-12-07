import { fc, it } from "@fast-check/vitest"
import { afterEach, beforeAll, describe, expect, vi } from "vitest"

import { SOURCE_STAMPS_KEY, SourceCache } from "../cache/cache"
import { CountingStore } from "../cache/counting-store"
import { ProvidersService, type SourceDefinition } from "../providers"
import { aggregateModels } from "./derive"
import { buildDiagnostics } from "./diagnostics"
import { fixtures } from "./fixture-inputs"
import { ModelAggregatorService } from "."

vi.mock("./diagnostics", async (importOriginal) => {
  const original = await importOriginal<typeof import("./diagnostics")>()
  return { ...original, buildDiagnostics: vi.fn(original.buildDiagnostics) }
})

const payloads = [
  ...Object.values(ProvidersService.metricSources).map((source) => ({
    key: source.cacheKey,
    value: fixtures[source.name],
  })),
  { key: ProvidersService.catalog.cacheKey, value: fixtures.modelsDev },
]
const sources: ReadonlyArray<SourceDefinition<unknown>> = [
  ...Object.values(ProvidersService.metricSources),
  ProvidersService.catalog,
]
const fixturePayloads = new Map<string, unknown>(
  payloads.map(({ key, value }) => [key, value.payload]),
)
/** The earliest fixture's fetch time, so no fixture is stale and nothing reaches the network. */
const start = Math.min(...payloads.map(({ value }) => Date.parse(value.fetchedAt)))
const HOUR = 60 * 60 * 1000
const SNAPSHOT_KEY = "llm-scores:snapshot:build-1"

const payloadReads = (store: CountingStore) =>
  store.valueReads.filter((key) => !key.startsWith("llm-scores:snapshot:")).length
const snapshotDownloads = (store: CountingStore) =>
  store.valueReads.filter((key) => key === SNAPSHOT_KEY).length
const snapshotUploads = (store: CountingStore) =>
  store.valueWrites.filter((key) => key === SNAPSHOT_KEY).length

async function seededStore(clock: { now: number }) {
  const store = new CountingStore(() => clock.now)
  for (const { key, value } of payloads) {
    await store.setWithHashField(key, value, SOURCE_STAMPS_KEY, key, value.fetchedAt)
  }
  store.reset()
  return store
}

/** Work the services handed off to run after the response. */
const background: Array<Promise<unknown>> = []

/** Waits for every hand-off, including any a finished one started, and for refreshes under way. */
async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 0))
  while (background.length > 0) {
    await Promise.all(background.splice(0))
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

function service(store: CountingStore, clock: { now: number }, buildId = "build-1") {
  const now = () => clock.now
  return new ModelAggregatorService(new SourceCache(store, now), buildId, now, true, (task) => {
    background.push(task)
  })
}

/** Saves a changed copy of one source, as another instance's refresh does. */
async function refreshMetr(store: CountingStore, refreshedAt: string) {
  const { cacheKey } = ProvidersService.metricSources.metr
  await store.setWithHashField(
    cacheKey,
    { ...fixtures.metr, fetchedAt: refreshedAt },
    SOURCE_STAMPS_KEY,
    cacheKey,
    refreshedAt,
  )
}

/** Holds every read of the sources' payloads until `release`, so a test can see who waits on them. */
function holdPayloadReads(store: CountingStore) {
  const get = store.get.bind(store)
  let release!: () => void
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  store.get = async (key) => {
    if (!key.startsWith("llm-scores:snapshot:") && !key.endsWith(":lock")) await released
    return get(key)
  }

  return () => {
    store.get = get
    release()
  }
}

/**
 * Every source answers its fixture again, so a refresh finds nothing new. Answering later, as
 * the network does, keeps a refresh's own store reads out of the request that started it.
 */
function upstreamsUnchanged({ answerLater = false } = {}) {
  return sources.map((source) =>
    vi.spyOn(source, "fetchPayload").mockImplementation(async () => {
      if (answerLater) await new Promise((resolve) => setTimeout(resolve, 0))
      return structuredClone(fixturePayloads.get(source.cacheKey))
    }),
  )
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe("snapshot caching", () => {
  it("builds from the payloads once, then answers from memory without touching the store", async () => {
    const clock = { now: start }
    const store = await seededStore(clock)
    const aggregator = service(store, clock)

    const first = await aggregator.getSnapshot()
    expect(payloadReads(store)).toBe(payloads.length)
    await settle()

    store.reset()
    clock.now += 1_000
    expect(await aggregator.getSnapshot()).toBe(first)
    expect(store.commands).toBe(0)
  })

  it("checks only the stamps once its memory is a few seconds old", async () => {
    const clock = { now: start }
    const store = await seededStore(clock)
    const aggregator = service(store, clock)
    const first = await aggregator.getSnapshot()
    await settle()

    store.reset()
    clock.now += 10_000
    expect(await aggregator.getSnapshot()).toBe(first)
    expect(store.hashReads).toEqual([SOURCE_STAMPS_KEY])
    expect(store.commands).toBe(1)
  })

  it("lets a cold instance of the same deploy download the built snapshot instead of every source", async () => {
    const clock = { now: start }
    const store = await seededStore(clock)
    const built = await service(store, clock).getSnapshot()
    await settle()

    store.reset()
    const cold = await service(store, clock).getSnapshot()
    expect(cold).toEqual(built)
    expect(payloadReads(store)).toBe(0)
    expect(snapshotDownloads(store)).toBe(1)
  })

  it("never reuses a snapshot another deploy built", async () => {
    const clock = { now: start }
    const store = await seededStore(clock)
    await service(store, clock, "build-1").getSnapshot()
    await settle()

    store.reset()
    await service(store, clock, "build-2").getSnapshot()
    expect(payloadReads(store)).toBe(payloads.length)
  })

  it("keeps serving its snapshot once a source's content changes, then rebuilds from that source alone", async () => {
    const clock = { now: start }
    const store = await seededStore(clock)
    const aggregator = service(store, clock)
    const first = await aggregator.getSnapshot()
    await settle()

    const refreshedAt = new Date(start + 1).toISOString()
    await refreshMetr(store, refreshedAt)
    store.reset()
    clock.now += 10_000
    const release = holdPayloadReads(store)

    expect(await aggregator.getSnapshot()).toBe(first)
    release()
    await settle()

    const second = await aggregator.getSnapshot()
    expect(second).not.toBe(first)
    expect(second.fetchedAt.metr).toBe(refreshedAt)
    expect(payloadReads(store)).toBe(1)
    expect(snapshotDownloads(store)).toBe(0)
    expect(snapshotUploads(store)).toBe(1)
  })

  it("lets a warm instance take the snapshot another instance built of the same version", async () => {
    const clock = { now: start }
    const store = await seededStore(clock)
    const first = service(store, clock)
    const second = service(store, clock)
    await first.getSnapshot()
    await settle()
    const before = await second.getSnapshot()
    await settle()

    const refreshedAt = new Date(start + 1).toISOString()
    await refreshMetr(store, refreshedAt)
    clock.now += 10_000
    await first.getSnapshot()
    await settle()

    store.reset()
    clock.now += 10_000
    expect(await second.getSnapshot()).toBe(before)
    await settle()
    expect((await second.getSnapshot()).fetchedAt.metr).toBe(refreshedAt)
    expect(payloadReads(store)).toBe(0)
    expect(snapshotDownloads(store)).toBe(1)
  })

  it("leaves a shared snapshot of another version where it is, and builds", async () => {
    const clock = { now: start }
    const store = await seededStore(clock)
    await service(store, clock).getSnapshot()
    await settle()

    const refreshedAt = new Date(start + 1).toISOString()
    await refreshMetr(store, refreshedAt)
    store.reset()
    const cold = service(store, clock)

    expect((await cold.getSnapshot()).fetchedAt.metr).toBe(refreshedAt)
    expect(snapshotDownloads(store)).toBe(0)
    expect(payloadReads(store)).toBe(payloads.length)
  })

  it("builds on the request only when it has nothing to serve", async () => {
    const clock = { now: start }
    const store = await seededStore(clock)
    const aggregator = service(store, clock)
    const release = holdPayloadReads(store)

    let answered = false
    const pending = aggregator.getSnapshot().then((snapshot) => {
      answered = true
      return snapshot
    })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(answered).toBe(false)

    release()
    expect((await pending).entries.length).toBeGreaterThan(0)
  })

  it("answers without waiting for the built snapshot to be saved", async () => {
    const clock = { now: start }
    const store = await seededStore(clock)
    const set = store.set.bind(store)
    let saved!: () => void
    const saving = new Promise<void>((resolve) => {
      saved = resolve
    })
    store.set = async (key: string, value: unknown) => {
      if (key.startsWith("llm-scores:snapshot:")) await saving
      return set(key, value)
    }

    expect((await service(store, clock).getSnapshot()).entries.length).toBeGreaterThan(0)
    expect(await store.get(SNAPSHOT_KEY)).toBeNull()

    saved()
    await settle()
    expect(await store.get(SNAPSHOT_KEY)).not.toBeNull()
  })

  it("leaves the diagnostics report to the diagnostics endpoint, which builds it once", async () => {
    const report = buildDiagnostics(
      aggregateModels({
        metricSources: [],
        catalog: { fetchedAt: null, version: null, payload: null },
      }),
    )
    vi.mocked(buildDiagnostics).mockClear().mockReturnValueOnce(report)
    const clock = { now: start }
    const aggregator = service(await seededStore(clock), clock)

    await aggregator.getSnapshot()
    await settle()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(buildDiagnostics).not.toHaveBeenCalled()

    expect(await aggregator.getDiagnostics()).toBe(report)
    expect(await aggregator.getDiagnostics()).toBe(report)
    expect(buildDiagnostics).toHaveBeenCalledOnce()
  })

  it("keeps the snapshot's tag until a source's content changes or the deploy changes", async () => {
    const clock = { now: start }
    const store = await seededStore(clock)
    const aggregator = service(store, clock)
    const { tag } = await aggregator.getTaggedSnapshot()

    clock.now += 10_000
    expect((await aggregator.getTaggedSnapshot()).tag).toBe(tag)
    expect((await service(store, clock, "build-2").getTaggedSnapshot()).tag).not.toBe(tag)

    await refreshMetr(store, new Date(start + 1).toISOString())
    clock.now += 10_000
    // The older snapshot is still what this answer carries, so its tag still names it.
    expect((await aggregator.getTaggedSnapshot()).tag).toBe(tag)
    await settle()
    expect((await aggregator.getTaggedSnapshot()).tag).not.toBe(tag)
  })

  it("stamps a copy stored before stamps existed, without replacing a stamp a refresh wrote since", async () => {
    const clock = { now: start }
    const store = new CountingStore(() => clock.now)
    for (const { key, value } of payloads) await store.set(key, value)
    const { cacheKey } = ProvidersService.metricSources.metr
    const refreshedAt = new Date(Date.parse(fixtures.metr.fetchedAt) + 1).toISOString()

    // A refresh saves a newer copy right after the build read the older one.
    const get = store.get.bind(store)
    let refreshed = false
    store.get = async (key) => {
      const value = await get(key)
      if (key === cacheKey && !refreshed) {
        refreshed = true
        await store.setWithHashField(
          cacheKey,
          { ...fixtures.metr, fetchedAt: refreshedAt },
          SOURCE_STAMPS_KEY,
          cacheKey,
          refreshedAt,
        )
      }
      return value
    }
    await service(store, clock).getSnapshot()
    await settle()

    const stamps = await store.getHash(SOURCE_STAMPS_KEY)
    expect(stamps?.[cacheKey]).toBe(refreshedAt)
    expect(stamps?.[ProvidersService.catalog.cacheKey]).toBe(fixtures.modelsDev.fetchedAt)
  })
})

describe("a day of refreshes that find nothing new", () => {
  /** The store's copy of the snapshot this deploy built, so each run starts cold without a build. */
  const shared = new Map<string, unknown>()
  beforeAll(async () => {
    const clock = { now: start }
    const store = await seededStore(clock)
    await service(store, clock).getSnapshot()
    await settle()
    for (const key of store.valueWrites) shared.set(key, await store.get(key))
  })

  const gapArb = fc.constantFrom(0, 1, 4_999, 5_000, 5_001, 59_999, 60_000, HOUR, HOUR + 1)

  it.prop([fc.array(gapArb, { minLength: 1, maxLength: 25 })], { numRuns: 20 })(
    "serves one snapshot at any pace of checks, reading only the stamps, at most every 5 seconds",
    async (gaps) => {
      const clock = { now: start }
      const store = await seededStore(clock)
      for (const [key, value] of shared) await store.set(key, value)
      const upstreams = upstreamsUnchanged({ answerLater: true })
      const aggregator = service(store, clock)
      store.reset()
      const first = await aggregator.getSnapshot()
      await settle()
      let checkedAt = clock.now

      for (const gap of gaps) {
        clock.now += gap
        const before = {
          commands: store.commands,
          stamps: store.hashReads.length,
          values: store.valueReads.length,
        }
        expect(await aggregator.getSnapshot()).toBe(first)
        const fresh = clock.now - checkedAt < 5_000

        // A stale check may also start a source's refresh, whose lock and stamp are its own work.
        if (fresh) expect(store.commands).toBe(before.commands)
        expect(store.hashReads.length - before.stamps).toBe(fresh ? 0 : 1)
        expect(store.valueReads.length).toBe(before.values)
        if (!fresh) checkedAt = clock.now
        await settle()
      }
      // An instance that downloaded the snapshot holds no payloads, so a refresh compares against
      // the stored copy once.
      const refreshed = sources
        .filter((_, index) => upstreams[index].mock.calls.length > 0)
        .map((source) => source.cacheKey)
      const reads = store.valueReads.filter((key) => !key.startsWith("llm-scores:snapshot:"))
      expect(new Set(reads).size).toBe(reads.length)
      for (const key of reads) expect(refreshed).toContain(key)
      expect(snapshotDownloads(store)).toBe(1)
      expect(store.valueWrites).toEqual([])
      vi.restoreAllMocks()
    },
    30_000,
  )

  it("moves a few kilobytes an hour, not megabytes: no payload, no rebuild, the same tag", async () => {
    const clock = { now: start }
    const store = await seededStore(clock)
    const upstreams = upstreamsUnchanged()
    const aggregator = service(store, clock)
    const first = await aggregator.getTaggedSnapshot()
    await settle()
    const storedBytes = payloads.reduce((sum, { value }) => sum + JSON.stringify(value).length, 0)

    store.reset()
    for (let hour = 1; hour <= 24; hour++) {
      clock.now = start + hour * (HOUR + 60_000)
      await aggregator.getSnapshot()
      await settle()
      clock.now += 10_000
      await aggregator.getSnapshot()
      await settle()
    }

    const refreshes = upstreams.reduce((sum, upstream) => sum + upstream.mock.calls.length, 0)
    expect(refreshes).toBeGreaterThan(24 * 5)
    expect(store.valueReads).toEqual([])
    expect(store.valueWrites).toEqual([])
    expect(store.bytesWritten).toBeLessThan(refreshes * 100)
    expect(store.bytesRead + store.bytesWritten).toBeLessThan(storedBytes / 4)
    const last = await aggregator.getTaggedSnapshot()
    expect(last.tag).toBe(first.tag)
    expect(last.snapshot.entries).toBe(first.snapshot.entries)
  })

  it("still shows readers when each source was last checked", async () => {
    const clock = { now: start }
    const store = await seededStore(clock)
    upstreamsUnchanged()
    const aggregator = service(store, clock)
    await aggregator.getSnapshot()
    await settle()

    clock.now = start + 25 * HOUR
    await aggregator.getSnapshot()
    await settle()
    const checkedAt = new Date(clock.now).toISOString()
    await refreshMetr(store, new Date(clock.now + 1).toISOString())
    clock.now += 10_000
    await aggregator.getSnapshot()
    await settle()

    expect((await aggregator.getSnapshot()).fetchedAt.deepswe).toBe(checkedAt)
  })
})

describe("a source that has no copy and can't be fetched", () => {
  it("is asked for once a minute, not on every check, while the rest is served from memory", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const clock = { now: start }
    const store = await seededStore(clock)
    const { metr } = ProvidersService.metricSources
    await store.set(metr.cacheKey, null)
    await store.setHashField(SOURCE_STAMPS_KEY, metr.cacheKey, null)
    const upstream = vi.spyOn(metr, "fetchPayload").mockRejectedValue(new Error("down"))
    const aggregator = service(store, clock)
    await aggregator.getSnapshot()
    await settle()

    store.reset()
    upstream.mockClear()
    for (let check = 0; check < 120; check++) {
      clock.now += 5_000
      await aggregator.getSnapshot()
      await settle()
    }

    expect(upstream.mock.calls.length).toBeLessThanOrEqual(10)
    expect(store.valueReads.filter((key) => key !== metr.cacheKey)).toEqual([])
  })
})

describe("with the store unreachable", () => {
  it("keeps serving its snapshot, fetches nothing upstream, and asks the store less and less often", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const clock = { now: start }
    const store = await seededStore(clock)
    const upstreams = upstreamsUnchanged()
    const aggregator = service(store, clock)
    const first = await aggregator.getSnapshot()
    await settle()

    store.unreachable = true
    store.reset()
    for (let check = 0; check < 12 * 60; check++) {
      clock.now += 5_000
      expect(await aggregator.getSnapshot()).toBe(first)
    }
    await settle()

    expect(upstreams.every((upstream) => upstream.mock.calls.length === 0)).toBe(true)
    expect(store.commands).toBeLessThan(20)

    store.unreachable = false
    clock.now += 5 * 60 * 1000
    expect(await aggregator.getSnapshot()).toBe(first)
    expect(store.valueReads).toEqual([])
  })

  it("builds once from the sources when it starts with nothing, then keeps serving that", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const clock = { now: start }
    const store = new CountingStore(() => clock.now)
    store.unreachable = true
    const upstreams = upstreamsUnchanged()
    const aggregator = service(store, clock)

    const first = await aggregator.getSnapshot()
    expect(first.entries.length).toBeGreaterThan(0)
    for (let check = 0; check < 60; check++) {
      clock.now += 5_000
      expect(await aggregator.getSnapshot()).toBe(first)
    }
    await settle()

    expect(upstreams.every((upstream) => upstream.mock.calls.length === 1)).toBe(true)
  })
})

describe("refreshing sources on demand", () => {
  const listing = ProvidersService.metricSources.modelsDevListing
  const fullListing = fixtures.modelsDevListing.payload

  /** A store whose models.dev listing is the oldest copy and lacks a model the source now lists. */
  async function storeMissingListedModel(clock: { now: number }) {
    const store = await seededStore(clock)
    const [, ...rest] = fullListing.rows
    await store.set(listing.cacheKey, {
      fetchedAt: new Date(start).toISOString(),
      payload: { ...fullListing, rows: rest },
    })
    store.reset()
    return store
  }

  it("fetches a fresh source now, rebuilds from it and names the models it added", async () => {
    const clock = { now: start }
    const store = await storeMissingListedModel(clock)
    const aggregator = service(store, clock)
    const before = await aggregator.getSnapshot()
    const fetch = vi.spyOn(listing, "fetchPayload").mockResolvedValue(fullListing)

    clock.now += 1_000
    const result = await aggregator.refreshSources(["modelsDevListing"])
    expect(fetch).toHaveBeenCalledOnce()
    fetch.mockRestore()

    expect(result.refreshed).toEqual([
      { source: "modelsDevListing", fetchedAt: new Date(clock.now).toISOString() },
    ])
    expect(result.added.length).toBeGreaterThan(0)
    expect(before.entries.map((entry) => entry.id)).not.toContain(result.added[0].id)
    expect((await aggregator.getSnapshot()).entries.map((entry) => entry.id)).toContain(
      result.added[0].id,
    )
  })

  it("keeps a source's last good copy when its fetch fails", async () => {
    const clock = { now: start }
    const store = await seededStore(clock)
    const aggregator = service(store, clock)
    const before = await aggregator.getSnapshot()
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const fetch = vi.spyOn(listing, "fetchPayload").mockRejectedValue(new Error("offline"))

    const result = await aggregator.refreshSources(["modelsDevListing"])
    fetch.mockRestore()
    warn.mockRestore()

    expect(result).toEqual({
      refreshed: [{ source: "modelsDevListing", fetchedAt: null }],
      added: [],
    })
    expect((await aggregator.getSnapshot()).entries).toEqual(before.entries)
  })
})
