import { fc, it } from "@fast-check/vitest"
import { afterEach, beforeAll, describe, expect, vi } from "vitest"

import {
  CHECKED_SUFFIX,
  SNAPSHOT_INDEX_FIELD,
  SOURCE_STAMPS_KEY,
  STAMPS_CHECK_INTERVAL_MS,
  snapshotPartsKey,
} from "#/packages/contracts"

import { CountingStore } from "../cache/counting-store"
import { ProvidersService } from "../providers"
import { fixtures } from "./fixture-inputs"
import {
  fixturePayloads,
  payloads,
  seededStore,
  service,
  settle,
  sources,
  start,
} from "./fixture-service"

const HOUR = 60 * 60 * 1000
const SHARED_KEY = snapshotPartsKey("build-1")

const payloadReads = (store: CountingStore) => store.valueReads.length
const isPart = (field: string) =>
  field.startsWith(`${SHARED_KEY} `) && field !== `${SHARED_KEY} ${SNAPSHOT_INDEX_FIELD}`
const partDownloads = (store: CountingStore) => store.fieldReads.filter(isPart).length
const partUploads = (store: CountingStore) => store.fieldWrites.filter(isPart).length
const indexUploads = (store: CountingStore) =>
  store.fieldWrites.filter((field) => field === `${SHARED_KEY} ${SNAPSHOT_INDEX_FIELD}`).length

/** Saves a changed copy of one source, as another instance's refresh does. */
async function refreshBoard(store: CountingStore, refreshedAt: string) {
  const { cacheKey } = ProvidersService.metricSources.arcPrize
  await store.setWithHashField(
    cacheKey,
    { ...fixtures.arcPrize, fetchedAt: refreshedAt },
    SOURCE_STAMPS_KEY,
    cacheKey,
    refreshedAt,
  )
}

/** The ARC Prize payload with its last row gone, a change to that source's rows alone. */
function shorterBoard(payload: typeof fixtures.arcPrize.payload) {
  return { rows: payload.rows.slice(0, -1) }
}

/** Saves a copy of ARC Prize whose rows changed, as another instance's refresh does. */
async function shortenBoard(store: CountingStore, refreshedAt: string) {
  const { cacheKey } = ProvidersService.metricSources.arcPrize
  await store.setWithHashField(
    cacheKey,
    {
      payload: { ...fixtures.arcPrize.payload, ...shorterBoard(fixtures.arcPrize.payload) },
      fetchedAt: refreshedAt,
    },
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
    if (!key.endsWith(":lock")) await released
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

  it("lets a cold instance of the same deploy download the built snapshot's parts instead of every source", async () => {
    const clock = { now: start }
    const store = await seededStore(clock)
    const built = await service(store, clock).getSnapshot()
    await settle()
    const shared = (await store.getHashFieldNames(SHARED_KEY)).length

    store.reset()
    const cold = await service(store, clock).getSnapshot()
    expect(cold).toEqual(built)
    expect(payloadReads(store)).toBe(0)
    expect(partDownloads(store)).toBe(shared - 1)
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

  it("keeps serving its snapshot once a source's stamp moves, then rebuilds from that source alone", async () => {
    const clock = { now: start }
    const store = await seededStore(clock)
    const aggregator = service(store, clock)
    const first = await aggregator.getSnapshot()
    await settle()

    const refreshedAt = new Date(start + 1).toISOString()
    await refreshBoard(store, refreshedAt)
    store.reset()
    clock.now += STAMPS_CHECK_INTERVAL_MS
    const release = holdPayloadReads(store)

    expect(await aggregator.getSnapshot()).toBe(first)
    release()
    await settle()

    const second = await aggregator.getSnapshot()
    expect(second).not.toBe(first)
    expect(second.fetchedAt.arcPrize).toBe(refreshedAt)
    expect(payloadReads(store)).toBe(1)
    expect(partDownloads(store)).toBe(0)
    // Only the age moved, which the index carries: every part is the one already shared.
    expect(indexUploads(store)).toBe(1)
    expect(partUploads(store)).toBe(0)
  })

  it("shares only the parts a change touched, and drops the ones no version names", async () => {
    const clock = { now: start }
    const store = await seededStore(clock)
    const aggregator = service(store, clock)
    const before = await aggregator.getSnapshotIndex()
    await settle()
    const sharedBefore = await store.getHashFieldNames(SHARED_KEY)

    await shortenBoard(store, new Date(start + 1).toISOString())
    store.reset()
    clock.now += STAMPS_CHECK_INTERVAL_MS
    await aggregator.getSnapshot()
    await settle()
    const after = await aggregator.getSnapshotIndex()

    expect(after.index.variants.arcPrize).not.toBe(before.index.variants.arcPrize)
    expect(after.index.logos).toBe(before.index.logos)
    const changed = new Set(
      [after.index.entries, ...Object.values(after.index.variants)].filter(
        (hash) => !sharedBefore.includes(hash),
      ),
    )
    expect(partUploads(store)).toBe(changed.size)
    expect(changed.size).toBeLessThanOrEqual(2)
    const sharedAfter = await store.getHashFieldNames(SHARED_KEY)
    expect(sharedAfter).not.toContain(before.index.variants.arcPrize)
    expect(sharedAfter).toContain(after.index.variants.arcPrize)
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
    await refreshBoard(store, refreshedAt)
    clock.now += STAMPS_CHECK_INTERVAL_MS
    await first.getSnapshot()
    await settle()

    store.reset()
    clock.now += STAMPS_CHECK_INTERVAL_MS
    expect(await second.getSnapshot()).toBe(before)
    await settle()
    expect((await second.getSnapshot()).fetchedAt.arcPrize).toBe(refreshedAt)
    expect(payloadReads(store)).toBe(0)
    expect(partDownloads(store)).toBeGreaterThan(0)
  })

  it("leaves a shared snapshot of another version where it is, and builds", async () => {
    const clock = { now: start }
    const store = await seededStore(clock)
    await service(store, clock).getSnapshot()
    await settle()

    const refreshedAt = new Date(start + 1).toISOString()
    await refreshBoard(store, refreshedAt)
    store.reset()
    const cold = service(store, clock)

    expect((await cold.getSnapshot()).fetchedAt.arcPrize).toBe(refreshedAt)
    expect(partDownloads(store)).toBe(0)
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
    const updateHash = store.updateHash.bind(store)
    let saved!: () => void
    const saving = new Promise<void>((resolve) => {
      saved = resolve
    })
    store.updateHash = async (...update) => {
      await saving
      return updateHash(...update)
    }

    expect((await service(store, clock).getSnapshot()).entries.length).toBeGreaterThan(0)
    expect(await store.getHashFieldNames(SHARED_KEY)).toEqual([])

    saved()
    await settle()
    expect(await store.getHashFieldNames(SHARED_KEY)).toContain("index")
  })

  it("leaves the diagnostics report to the diagnostics endpoint, which builds it once", async () => {
    const logged = vi.spyOn(console, "info").mockImplementation(() => {})
    const reports = () =>
      logged.mock.calls.filter(([line]) => String(line).startsWith("[aggregator] rebuilt")).length
    const clock = { now: start }
    const aggregator = service(await seededStore(clock), clock)

    await aggregator.getSnapshot()
    await settle()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(reports()).toBe(0)

    const report = await aggregator.getDiagnostics()
    expect(await aggregator.getDiagnostics()).toBe(report)
    expect(reports()).toBe(1)
  })

  it("keeps the snapshot's tag until a source's content changes or the deploy changes", async () => {
    const clock = { now: start }
    const store = await seededStore(clock)
    const aggregator = service(store, clock)
    const { tag } = await aggregator.getTaggedSnapshot()

    clock.now += STAMPS_CHECK_INTERVAL_MS
    expect((await aggregator.getTaggedSnapshot()).tag).toBe(tag)
    expect((await service(store, clock, "build-2").getTaggedSnapshot()).tag).not.toBe(tag)

    await refreshBoard(store, new Date(start + 1).toISOString())
    clock.now += STAMPS_CHECK_INTERVAL_MS
    // The older snapshot is still what this answer carries, so its tag still names it.
    expect((await aggregator.getTaggedSnapshot()).tag).toBe(tag)
    await settle()
    expect((await aggregator.getTaggedSnapshot()).tag).not.toBe(tag)
  })

  it("stamps a copy stored before stamps existed, without replacing a stamp a refresh wrote since", async () => {
    const clock = { now: start }
    const store = new CountingStore(() => clock.now)
    for (const { key, value } of payloads) await store.set(key, value)
    const { cacheKey } = ProvidersService.metricSources.arcPrize
    const refreshedAt = new Date(Date.parse(fixtures.arcPrize.fetchedAt) + 1).toISOString()

    // A refresh saves a newer copy right after the build read the older one.
    const get = store.get.bind(store)
    let refreshed = false
    store.get = async (key) => {
      const value = await get(key)
      if (key === cacheKey && !refreshed) {
        refreshed = true
        await store.setWithHashField(
          cacheKey,
          { ...fixtures.arcPrize, fetchedAt: refreshedAt },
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

describe("the snapshot in parts", () => {
  async function partsOf(aggregator: ReturnType<typeof service>, hashes: ReadonlyArray<string>) {
    return new Map(
      await Promise.all(
        hashes.map(async (hash) => [hash, await aggregator.getSnapshotPart(hash)] as const),
      ),
    )
  }

  it("names parts that put the snapshot back together, under the snapshot's tag", async () => {
    const clock = { now: start }
    const aggregator = service(await seededStore(clock), clock)
    const { tag, index } = await aggregator.getSnapshotIndex()
    const hashes = [index.entries, index.logos, ...Object.values(index.variants)]
    const parts = await partsOf(aggregator, hashes)
    const read = (hash: string): unknown => JSON.parse(parts.get(hash) ?? "null")

    expect(tag).toBe((await aggregator.getTaggedSnapshot()).tag)
    expect({
      ...(index.editions && { editions: index.editions }),
      entries: read(index.entries),
      logos: read(index.logos),
      variants: Object.fromEntries(
        Object.entries(index.variants).map(([source, hash]) => [source, read(hash)]),
      ),
      fetchedAt: index.fetchedAt,
    }).toEqual(await aggregator.getSnapshot())
  })

  it("keeps serving a replaced version's parts, for a page that read the older index", async () => {
    const clock = { now: start }
    const store = await seededStore(clock)
    const aggregator = service(store, clock)
    const before = (await aggregator.getSnapshotIndex()).index
    await settle()

    await shortenBoard(store, new Date(start + 1).toISOString())
    clock.now += STAMPS_CHECK_INTERVAL_MS
    await aggregator.getSnapshot()
    await settle()

    expect((await aggregator.getSnapshotIndex()).index.variants.arcPrize).not.toBe(
      before.variants.arcPrize,
    )
    expect(await aggregator.getSnapshotPart(before.variants.arcPrize)).not.toBeNull()
    expect(await aggregator.getSnapshotPart("0".repeat(32))).toBeNull()
  })
})

describe("a day of refreshes that find nothing new", () => {
  /** The store's copy of the parts this deploy built, so each run starts cold without a build. */
  let shared: Record<string, string> = {}
  beforeAll(async () => {
    const clock = { now: start }
    const store = await seededStore(clock)
    await service(store, clock).getSnapshot()
    await settle()
    const fields = (await store.getHash(SHARED_KEY)) ?? {}
    shared = Object.fromEntries(
      Object.entries(fields).map(([field, value]) => [field, String(value)]),
    )
  })

  const gapArb = fc.constantFrom(
    0,
    1,
    STAMPS_CHECK_INTERVAL_MS - 1,
    STAMPS_CHECK_INTERVAL_MS,
    STAMPS_CHECK_INTERVAL_MS + 1,
    59_999,
    60_000,
    HOUR,
    HOUR + 1,
  )

  it.prop([fc.array(gapArb, { minLength: 1, maxLength: 25 })], { numRuns: 20 })(
    "serves one snapshot at any pace of checks, reading only the stamps, at most once per check interval",
    async (gaps) => {
      const clock = { now: start }
      const store = await seededStore(clock)
      await store.updateHash(SHARED_KEY, shared, [], 60)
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
        const fresh = clock.now - checkedAt < STAMPS_CHECK_INTERVAL_MS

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
      const reads = store.valueReads
      expect(new Set(reads).size).toBe(reads.length)
      for (const key of reads) expect(refreshed).toContain(key)
      expect(partDownloads(store)).toBe(Object.keys(shared).length - 1)
      expect(store.valueWrites).toEqual([])
      vi.restoreAllMocks()
    },
  )

  // Refresh every source during the simulated day, regardless of when its fixture was captured.
  const dayStart = Math.max(...payloads.map(({ value }) => Date.parse(value.fetchedAt)))

  it("moves a few kilobytes an hour, not megabytes: no payload, no rebuild, the same tag", async () => {
    const clock = { now: dayStart }
    const store = await seededStore(clock)
    const upstreams = upstreamsUnchanged()
    const aggregator = service(store, clock)
    const first = await aggregator.getTaggedSnapshot()
    await settle()

    // Two snapshot requests per hour, plus one shared stamp read before saving the refreshes.
    const stampReadsPerHour = 3
    const stamps = Object.fromEntries(
      payloads.flatMap(({ key, value }) => [
        [key, value.fetchedAt],
        [key + CHECKED_SUFFIX, value.fetchedAt],
      ]),
    )
    const hours = 24
    for (const upstream of upstreams) upstream.mockClear()
    store.reset()
    for (let hour = 1; hour <= hours; hour++) {
      clock.now = dayStart + hour * (HOUR + 60_000)
      await aggregator.getSnapshot()
      await settle()
      clock.now += STAMPS_CHECK_INTERVAL_MS
      await aggregator.getSnapshot()
      await settle()
    }

    const refreshes = upstreams.reduce((sum, upstream) => sum + upstream.mock.calls.length, 0)
    expect(refreshes).toBeGreaterThan(hours * 5)
    for (const upstream of upstreams) expect(upstream).toHaveBeenCalled()
    expect(store.valueReads).toEqual([])
    expect(store.valueWrites).toEqual([])
    expect(store.bytesWritten).toBeLessThan(refreshes * 100)
    expect(store.bytesRead).toBeLessThanOrEqual(
      hours * stampReadsPerHour * JSON.stringify(stamps).length,
    )
    const last = await aggregator.getTaggedSnapshot()
    expect(last.tag).toBe(first.tag)
    expect(last.snapshot.entries).toBe(first.snapshot.entries)
  })

  it("still shows readers when each source was last checked", async () => {
    const clock = { now: dayStart }
    const store = await seededStore(clock)
    upstreamsUnchanged()
    const aggregator = service(store, clock)
    await aggregator.getSnapshot()
    await settle()

    clock.now = dayStart + 25 * HOUR
    await aggregator.getSnapshot()
    await settle()
    const checkedAt = new Date(clock.now).toISOString()
    await refreshBoard(store, new Date(clock.now + 1).toISOString())
    clock.now += STAMPS_CHECK_INTERVAL_MS
    await aggregator.getSnapshot()
    await settle()

    expect((await aggregator.getSnapshot()).fetchedAt.terminalBench).toBe(checkedAt)
  })
})

describe("a source that has no copy and can't be fetched", () => {
  it("is asked for once a minute, not on every check, while the rest is served from memory", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const clock = { now: start }
    const store = await seededStore(clock)
    const { arcPrize: board } = ProvidersService.metricSources
    await store.set(board.cacheKey, null)
    await store.setHashField(SOURCE_STAMPS_KEY, board.cacheKey, null)
    const upstream = vi.spyOn(board, "fetchPayload").mockRejectedValue(new Error("down"))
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
    expect(store.valueReads.filter((key) => key !== board.cacheKey)).toEqual([])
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
