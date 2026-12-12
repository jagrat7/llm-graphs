import { fc, it } from "@fast-check/vitest"
import { afterEach, describe, expect, vi } from "vitest"

import type { SourceDefinition } from "../providers"

import {
  COLD_FAILURE_RETRY_MS,
  SOURCE_STAMPS_KEY,
  STAMPS_CHECK_INTERVAL_MS,
} from "#/packages/contracts"

import { MemoryStore, SourceCache } from "./cache"
import { CountingStore } from "./counting-store"

const HOUR = 60 * 60 * 1000

function source(fetchPayload: () => Promise<string>): SourceDefinition<string> {
  return { name: "terminalBench", cacheKey: "test:source", refreshWindowMs: HOUR, fetchPayload }
}

/** A fetch the test finishes by hand, to hold a request open. */
function pendingFetch() {
  const pending = { finish: (_value: string) => {} }
  const promise = new Promise<string>((resolve) => {
    pending.finish = resolve
  })

  return { ...pending, fetch: vi.fn(() => promise) }
}

async function flush() {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

afterEach(() => {
  vi.useRealTimers()
})

describe("SourceCache", () => {
  it("fetches once on a cold cache, then answers from the stored copy", async () => {
    const fetchPayload = vi.fn(async () => "v1")
    const cache = new SourceCache(new MemoryStore(), () => 0)

    await expect(cache.read(source(fetchPayload))).resolves.toEqual({
      payload: "v1",
      fetchedAt: new Date(0).toISOString(),
      checkedAt: new Date(0).toISOString(),
    })
    await expect(cache.read(source(fetchPayload))).resolves.toMatchObject({ payload: "v1" })
    expect(fetchPayload).toHaveBeenCalledTimes(1)
  })

  it("answers a stale read from the old copy and refreshes once in the background", async () => {
    let now = 0
    const store = new MemoryStore()
    const cache = new SourceCache(store, () => now)
    const fetchPayload = vi.fn(async () => "v1")
    await cache.read(source(fetchPayload))

    now = 2 * HOUR
    fetchPayload.mockImplementation(async () => "v2")
    const reads = await Promise.all([
      cache.read(source(fetchPayload)),
      cache.read(source(fetchPayload)),
    ])
    await flush()

    expect(reads.map((read) => read?.payload)).toEqual(["v1", "v1"])
    expect(fetchPayload).toHaveBeenCalledTimes(2)
    await expect(cache.read(source(fetchPayload))).resolves.toMatchObject({ payload: "v2" })
  })

  it("keeps the last good copy when a refresh fails, however old it is", async () => {
    let now = 0
    const cache = new SourceCache(new MemoryStore(), () => now)
    const fetchPayload = vi.fn(async () => "v1")
    await cache.read(source(fetchPayload))

    now = 30 * 24 * HOUR
    fetchPayload.mockRejectedValue(new Error("down"))
    vi.spyOn(console, "warn").mockImplementation(() => {})
    await cache.read(source(fetchPayload))
    await flush()

    await expect(cache.read(source(fetchPayload))).resolves.toMatchObject({
      payload: "v1",
      fetchedAt: new Date(0).toISOString(),
    })
  })

  it("returns nothing when a cold fetch fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const cache = new SourceCache(new MemoryStore(), () => 0)

    await expect(cache.read(source(async () => Promise.reject(new Error("down"))))).resolves.toBe(
      null,
    )
  })

  it("fetches once when concurrent reads find nothing cached", async () => {
    const { fetch: fetchPayload, finish } = pendingFetch()
    const cache = new SourceCache(new MemoryStore(), () => 0)

    const reads = Promise.all([
      cache.read(source(fetchPayload)),
      cache.read(source(fetchPayload)),
      cache.read(source(fetchPayload)),
    ])
    await flush()
    finish("v1")

    expect((await reads).map((read) => read?.payload)).toEqual(["v1", "v1", "v1"])
    expect(fetchPayload).toHaveBeenCalledTimes(1)
  })

  it("never lets a slower, older fetch overwrite a newer copy", async () => {
    let now = 0
    const store = new MemoryStore()
    const cache = new SourceCache(store, () => now)
    const { fetch: slow, finish } = pendingFetch()

    const read = cache.read(source(slow))
    await flush()
    now = 10
    await store.set("test:source", { payload: "newer", fetchedAt: new Date(5).toISOString() })
    finish("older")

    await expect(read).resolves.toMatchObject({ payload: "newer" })
    await expect(store.get("test:source")).resolves.toMatchObject({ payload: "newer" })
  })

  it("keeps waiting on another instance's cold fetch, however long it runs", async () => {
    vi.useFakeTimers()
    const store = new MemoryStore()
    const cache = new SourceCache(store, () => 0)
    const fetchPayload = vi.fn(async () => "mine")
    const theirs = await store.acquireLock("test:source:lock", 30)

    const read = cache.read(source(fetchPayload))
    // The other instance's heartbeat keeps its lock through a ten-minute fetch.
    for (let elapsed = 0; elapsed < 10 * 60 * 1000; elapsed += 20_000) {
      await store.extendLock("test:source:lock", theirs ?? "", 30)
      await vi.advanceTimersByTimeAsync(20_000)
    }
    await store.set("test:source", { payload: "theirs", fetchedAt: new Date(0).toISOString() })
    await vi.advanceTimersByTimeAsync(1000)

    await expect(read).resolves.toMatchObject({ payload: "theirs" })
    expect(fetchPayload).not.toHaveBeenCalled()
  })

  it("fetches itself once another instance's cold fetch gives up", async () => {
    vi.useFakeTimers()
    const store = new MemoryStore()
    const cache = new SourceCache(store, () => 0)
    const fetchPayload = vi.fn(async () => "mine")
    const theirs = await store.acquireLock("test:source:lock", 5 * 60)

    const read = cache.read(source(fetchPayload))
    await vi.advanceTimersByTimeAsync(10_000)
    await store.releaseLock("test:source:lock", theirs ?? "")
    await vi.advanceTimersByTimeAsync(1000)

    await expect(read).resolves.toMatchObject({ payload: "mine" })
    expect(fetchPayload).toHaveBeenCalledTimes(1)
  })

  it("keeps a slow cold fetch's lock alive for as long as it runs", async () => {
    vi.useFakeTimers()
    const store = new MemoryStore()
    const cache = new SourceCache(store, () => 0)
    const { fetch: slow, finish } = pendingFetch()

    const read = cache.read(source(slow))
    await vi.advanceTimersByTimeAsync(2 * 60 * 1000)

    await expect(store.acquireLock("test:source:lock", 30)).resolves.toBeNull()
    finish("v1")
    await expect(read).resolves.toMatchObject({ payload: "v1" })
  })

  it("takes a turn within seconds when a cold fetch's holder dies", async () => {
    vi.useFakeTimers()
    const store = new MemoryStore()
    const cache = new SourceCache(store, () => 0)
    const fetchPayload = vi.fn(async () => "mine")
    // Taken and never extended or released, as by a process that died mid-fetch.
    await store.acquireLock("test:source:lock", 30)

    const read = cache.read(source(fetchPayload))
    await vi.advanceTimersByTimeAsync(31_000)

    await expect(read).resolves.toMatchObject({ payload: "mine" })
    expect(fetchPayload).toHaveBeenCalledTimes(1)
  })
})

describe("SourceCache's copy in memory", () => {
  it("downloads a payload once, then reads only the stamps until another instance's refresh moves its stamp", async () => {
    const clock = { now: 0 }
    const store = new CountingStore()
    await new SourceCache(store, () => 0).read(source(async () => "v1"))
    const reader = new SourceCache(store, () => clock.now)
    await reader.read(source(async () => "unused"))

    store.reset()
    for (let request = 0; request < 100; request++) {
      clock.now += 1_000
      await expect(reader.read(source(async () => "unused"))).resolves.toMatchObject({
        payload: "v1",
      })
    }
    expect(store.valueReads).toEqual([])
    expect(store.commands).toBe(100_000 / STAMPS_CHECK_INTERVAL_MS)

    await new SourceCache(store, () => clock.now).refreshNow(source(async () => "v2"))
    store.reset()
    clock.now += STAMPS_CHECK_INTERVAL_MS
    await expect(reader.read(source(async () => "unused"))).resolves.toMatchObject({
      payload: "v2",
    })
    expect(store.valueReads).toEqual(["test:source"])
  })

  it("saves only the time it checked when a refresh finds the same content", async () => {
    const clock = { now: 0 }
    const store = new CountingStore(() => clock.now)
    const cache = new SourceCache(store, () => clock.now)
    const big = "x".repeat(100_000)
    const fetchPayload = vi.fn(async () => big)
    await cache.read(source(fetchPayload))

    store.reset()
    clock.now = HOUR + 1
    await cache.read(source(fetchPayload))
    await flush()

    expect(fetchPayload).toHaveBeenCalledTimes(2)
    expect(store.valueWrites).toEqual([])
    expect(store.valueReads).toEqual([])
    expect(store.bytesWritten).toBeLessThan(200)
    expect((await store.getHash(SOURCE_STAMPS_KEY))?.["test:source"]).toBe(
      new Date(0).toISOString(),
    )
    await expect(cache.read(source(fetchPayload))).resolves.toEqual({
      payload: big,
      fetchedAt: new Date(0).toISOString(),
      checkedAt: new Date(HOUR + 1).toISOString(),
    })

    clock.now = 2 * HOUR
    await new SourceCache(store, () => clock.now).read(source(fetchPayload))
    await flush()
    expect(fetchPayload).toHaveBeenCalledTimes(2)

    clock.now = 2 * HOUR + 2
    await new SourceCache(store, () => clock.now).read(source(fetchPayload))
    await flush()
    expect(fetchPayload).toHaveBeenCalledTimes(3)
  })

  it("downloads a copy saved after its stamps were read only once", async () => {
    const clock = { now: 0 }
    const store = new CountingStore()
    await new SourceCache(store, () => 0).read(source(async () => "v1"))
    const reader = new SourceCache(store, () => clock.now)
    await reader.stamps([source(async () => "unused")])

    clock.now = 1_000
    await new SourceCache(store, () => clock.now).refreshNow(source(async () => "v2"))
    store.reset()
    for (let request = 0; request < 3; request++) {
      await expect(reader.read(source(async () => "unused"))).resolves.toMatchObject({
        payload: "v2",
      })
    }

    expect(store.valueReads).toEqual(["test:source"])
  })
})

describe("SourceCache with nothing stored and a failing source", () => {
  it("waits before fetching again, touching the store only for the stamps, and takes another instance's copy at once", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const clock = { now: 0 }
    const store = new CountingStore()
    const cache = new SourceCache(store, () => clock.now)
    const failing = vi.fn(async (): Promise<string> => {
      throw new Error("no key")
    })
    await expect(cache.read(source(failing))).resolves.toBeNull()

    store.reset()
    for (let request = 0; request < 50; request++) {
      clock.now += 1_000
      await expect(cache.read(source(failing))).resolves.toBeNull()
    }
    expect(failing).toHaveBeenCalledTimes(1)
    expect(store.valueReads).toEqual([])
    expect(store.commands).toBe(50_000 / STAMPS_CHECK_INTERVAL_MS)

    clock.now = COLD_FAILURE_RETRY_MS
    await cache.read(source(failing))
    expect(failing).toHaveBeenCalledTimes(2)

    await new SourceCache(store, () => clock.now).refreshNow(source(async () => "theirs"))
    clock.now += STAMPS_CHECK_INTERVAL_MS
    await expect(cache.read(source(failing))).resolves.toMatchObject({ payload: "theirs" })
    expect(failing).toHaveBeenCalledTimes(2)
  })
})

describe("SourceCache.refreshNow", () => {
  it("fetches again after a refresh that started before the caller's change", async () => {
    const cache = new SourceCache(new MemoryStore())
    const before = pendingFetch()
    const running = cache.refreshNow(source(before.fetch))
    await flush()
    const after = vi.fn(async () => "after the change")
    const refreshed = cache.refreshNow(source(after))

    before.finish("before the change")
    await running

    await expect(refreshed).resolves.toMatchObject({ payload: "after the change" })
    expect(after).toHaveBeenCalledTimes(1)
  })
})

describe("SourceCache with the store unreachable", () => {
  it("answers from memory without fetching again, and asks the store less and less often", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const clock = { now: 0 }
    const store = new CountingStore()
    const cache = new SourceCache(store, () => clock.now)
    const fetchPayload = vi.fn(async () => "v1")
    await cache.read(source(fetchPayload))

    store.unreachable = true
    store.reset()
    for (let second = 0; second < 30 * 60; second++) {
      clock.now += 1_000
      await expect(cache.read(source(fetchPayload))).resolves.toMatchObject({ payload: "v1" })
    }
    expect(fetchPayload).toHaveBeenCalledTimes(1)
    expect(store.commands).toBeLessThan(15)

    store.unreachable = false
    clock.now += 5 * 60 * 1000
    await expect(cache.read(source(fetchPayload))).resolves.toMatchObject({ payload: "v1" })
    expect(store.valueReads).toEqual([])
  })

  it("fetches a source it holds nothing of once, and keeps it for the process", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const store = new CountingStore()
    store.unreachable = true
    const cache = new SourceCache(store, () => 0)
    const fetchPayload = vi.fn(async () => "v1")

    await expect(cache.read(source(fetchPayload))).resolves.toMatchObject({ payload: "v1" })
    await expect(cache.read(source(fetchPayload))).resolves.toMatchObject({ payload: "v1" })
    expect(fetchPayload).toHaveBeenCalledTimes(1)
  })

  it("saves a copy the store lost, from the one in memory's next refresh", async () => {
    const clock = { now: 0 }
    const emptied = new CountingStore(() => clock.now)
    const moved = new SourceCache(emptied, () => clock.now)
    await moved.read(source(async () => "v1"))
    await emptied.set("test:source", null)
    await emptied.setHashField(SOURCE_STAMPS_KEY, "test:source", null)

    clock.now = STAMPS_CHECK_INTERVAL_MS
    await expect(moved.read(source(async () => "v1"))).resolves.toMatchObject({ payload: "v1" })
    await flush()
    await expect(emptied.get("test:source")).resolves.toMatchObject({ payload: "v1" })
  })
})

describe("semantic source validation", () => {
  it("keeps the last good copy when a successful HTTP refresh contains unusable measurements", async () => {
    const store = new MemoryStore()
    await store.set("test:source", { payload: "good", fetchedAt: new Date(0).toISOString() })
    const cache = new SourceCache(store, () => HOUR + 1)
    const invalid = {
      ...source(async () => "empty measurements"),
      validatePayload: () => {
        throw new Error("No valid score")
      },
    }
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    await expect(cache.read(invalid)).resolves.toMatchObject({ payload: "good" })
    await flush()
    await expect(store.get("test:source")).resolves.toMatchObject({ payload: "good" })
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})

const publishes = fc.array(
  fc.record({ instance: fc.nat({ max: 2 }), revision: fc.nat({ max: 12 }), body: fc.string() }),
  { minLength: 1, maxLength: 30 },
)

async function storedMarker(store: CountingStore) {
  return new SourceCache(store).changeMarker("examples")
}

describe("SourceCache.publish", () => {
  it.prop([publishes])(
    "keeps the copy of the highest revision published so far, taking a repair at that revision",
    async (sequence) => {
      const store = new CountingStore()
      const instances = [new SourceCache(store), new SourceCache(store), new SourceCache(store)]
      let highest: { revision: number; value: unknown } | undefined

      for (const [index, { instance, revision, body }] of sequence.entries()) {
        const value = { index, revision, body }
        const wrote = await instances[instance].publish("view", value, "examples", revision)

        expect(wrote).toBe(highest == null || revision >= highest.revision)
        if (wrote) highest = { revision, value }
        expect(await store.get("view")).toEqual(highest?.value)
        expect(await storedMarker(store)).toBe(String(highest?.revision))
      }
    },
  )

  it.prop([publishes, fc.scheduler()])(
    "keeps a copy at the highest revision however racing publishes land",
    async (sequence, scheduler) => {
      const store = new CountingStore()
      const write = store.setIfNewerRevision.bind(store)
      store.setIfNewerRevision = async (...args) => {
        await scheduler.schedule(Promise.resolve(), `revision ${args[4]}`)
        return write(...args)
      }
      const instances = [new SourceCache(store), new SourceCache(store), new SourceCache(store)]

      const racing = Promise.all(
        sequence.map(({ instance, revision, body }, index) =>
          instances[instance].publish("view", { index, revision, body }, "examples", revision),
        ),
      )
      await scheduler.waitAll()
      const wrote = await racing

      const top = Math.max(...sequence.map(({ revision }) => revision))
      expect(await store.get("view")).toMatchObject({ revision: top })
      expect(await storedMarker(store)).toBe(String(top))
      sequence.forEach(({ revision }, index) => {
        if (revision === top) expect(wrote[index]).toBe(true)
      })
    },
  )
})
