import { eq } from "drizzle-orm"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import {
  CHANGE_MARKER_PREFIX,
  CHANGE_RECORDS,
  EXAMPLES_VIEW_KEY,
  EXAMPLES_VIEW_RETRY_MS,
  SOURCE_STAMPS_KEY,
  STAMPS_CHECK_INTERVAL_MS,
} from "#/packages/contracts"

import { SourceCache, useSourceCache } from "../cache/cache"
import { CountingStore } from "../cache/counting-store"
import { useDatabase, type Connection } from "../db/client"
import { blocks, posts, revisions } from "../db/schema"
import { useTestDatabase } from "../db/test-database"
import { GraphPinsService } from "../graph-pins"
import { XPostsService } from "./index"
import { forgetView } from "./view"

const clock = { now: 0 }
let store = new CountingStore(() => clock.now)

const post = {
  id: "2059000000000000001",
  source: "x",
  url: "https://x.com/someone/status/2059000000000000001",
  authorKey: "someone",
  model: "veo-3-1",
  modelName: "Veo 3.1",
  category: "video",
  alt: "A clip",
  pOutput: 0.9,
  score: 10,
  foundAt: "2026-11-30T00:00:00.000Z",
  content: {
    source: "x",
    id: "2059000000000000001",
    url: "https://x.com/someone/status/2059000000000000001",
  },
}

/** Counts every query that reaches the database. */
function countQueries(connection: Connection) {
  const counted = { queries: 0 }
  const db = new Proxy(connection.db, {
    get(target, property, receiver) {
      counted.queries++
      return Reflect.get(target, property, receiver)
    },
  })
  useDatabase({
    db,
    atomic: (queries) => {
      counted.queries++
      return connection.atomic(queries)
    },
  })
  return counted
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {})
  clock.now += 60 * 60 * 1000
  store = new CountingStore(() => clock.now)
  useSourceCache(new SourceCache(store, () => clock.now))
  forgetView()
})

afterEach(() => {
  useSourceCache(undefined)
})

it("refuses to change the examples in a database they weren't copied into", async () => {
  const { db } = await useTestDatabase({ copied: false })

  await expect(XPostsService.setBlocked({ author: "another" }, true)).rejects.toThrow(
    "hasn't been migrated",
  )
  expect(await db.select().from(blocks)).toEqual([])
  expect(await XPostsService.examples()).toBeNull()
})

it("says the examples aren't loading, not that there are none, when it starts with both stores unreachable", async () => {
  useDatabase(null)
  store.unreachable = true

  expect(await XPostsService.examples()).toBeNull()
  // Null rather than an empty list, which would take the posts off a page that has some.
  expect(await XPostsService.taggedPosts()).toBeNull()
})

it("starts from the copy in Redis, then checks only the database's revision, in the background", async () => {
  const { db, connection } = await useTestDatabase()
  await db.insert(posts).values(post)
  const shown = await XPostsService.examples()
  expect(shown?.posts).toMatchObject([{ id: post.id }])

  forgetView()
  const counted = countQueries(connection)
  expect(await XPostsService.examples()).toEqual(shown)
  await vi.waitFor(() => expect(counted.queries).toBeGreaterThan(0))
  const check = counted.queries
  for (let request = 0; request < 100; request++) await XPostsService.examples()
  expect(counted.queries).toBe(check)
})

it("shows a change saved to the database whose shared copy never landed, once it restarts", async () => {
  const { db } = await useTestDatabase()
  await db.insert(posts).values(post)
  expect((await XPostsService.examples())?.posts).toHaveLength(1)

  // A block saved while Redis was down, by a process that then restarted before sharing it.
  await db.insert(blocks).values({ kind: "post", key: post.id })
  await db.update(revisions).set({ revision: 1 }).where(eq(revisions.record, "examples"))
  forgetView()

  await vi.waitFor(async () => {
    expect(await XPostsService.examples()).toMatchObject({ posts: [] })
  })
})

it("keeps showing the examples it has, and the pins it last read, through an outage", async () => {
  const { db } = await useTestDatabase()
  await db.insert(posts).values(post)
  await GraphPinsService.set("video", ["veo-3-1"])
  const shown = await XPostsService.examples()
  expect(shown?.posts).toHaveLength(1)

  useDatabase(null)
  store.unreachable = true
  store.reset()
  for (let request = 0; request < 600; request++) {
    clock.now += 1_000
    expect(await XPostsService.examples()).toBe(shown)
    expect(await GraphPinsService.read()).toEqual({ video: ["veo-3-1"] })
  }
  expect(store.commands).toBeLessThan(10)
})

it("serves a page's examples and pins from memory, with one small read every few seconds and no database", async () => {
  const { db, connection } = await useTestDatabase()
  await db.insert(posts).values(post)
  await GraphPinsService.set("video", ["veo-3-1"])
  await XPostsService.examples()
  await GraphPinsService.read()

  store.reset()
  const counted = countQueries(connection)
  for (let request = 0; request < 600; request++) {
    clock.now += 100
    await XPostsService.examples()
    await GraphPinsService.read()
  }

  expect(counted.queries).toBe(0)
  expect(store.valueReads).toEqual([])
  expect(store.hashReads.filter((key) => key !== SOURCE_STAMPS_KEY)).toEqual([])
  expect(store.commands).toBe(60_000 / STAMPS_CHECK_INTERVAL_MS)
})

// A server with no database and no shared copy read Redis for the copy on every request, which
// the Redis check's first run caught: 787 reads in 75 s of page views.
it("looks for a missing shared copy only when the marker moves, without a database to read instead", async () => {
  const { db } = await useTestDatabase()
  await db.insert(posts).values(post)
  await XPostsService.examples()
  const copy = await store.get(EXAMPLES_VIEW_KEY)
  const field = CHANGE_MARKER_PREFIX + CHANGE_RECORDS.examples
  const marker = Number((await store.getHash(SOURCE_STAMPS_KEY))?.[field])

  store = new CountingStore(() => clock.now)
  useSourceCache(new SourceCache(store, () => clock.now))
  useDatabase(null)
  forgetView()
  for (let request = 0; request < 600; request++) {
    clock.now += 100
    expect(await XPostsService.examples()).toBeNull()
  }
  expect(store.valueReads).toEqual([EXAMPLES_VIEW_KEY])
  expect(store.commands).toBe(1 + 60_000 / STAMPS_CHECK_INTERVAL_MS)

  // Another instance shares its copy, and the marker says so at the next stamps check.
  await store.setIfNewerRevision(EXAMPLES_VIEW_KEY, copy, SOURCE_STAMPS_KEY, field, marker)
  clock.now += STAMPS_CHECK_INTERVAL_MS
  expect((await XPostsService.examples())?.posts).toMatchObject([{ id: post.id }])
})

// Two of nine agent attempts at redoing 50fc29d also held the missing-copy wait while a database
// was only in its retry backoff, which put off the reload once that backoff was over.
it("reloads from the database once its retry wait is over, even after finding no shared copy meanwhile", async () => {
  const { db, connection } = await useTestDatabase()
  await db.insert(posts).values(post)
  let failing = true
  useDatabase({
    ...connection,
    db: new Proxy(db, {
      get(target, property, receiver) {
        if (failing) throw new Error("Neon is down")
        return Reflect.get(target, property, receiver)
      },
    }),
  })
  vi.useFakeTimers({ toFake: ["Date"] })
  try {
    const start = Date.now()
    expect(await XPostsService.examples()).toBeNull()
    failing = false

    vi.setSystemTime(start + EXAMPLES_VIEW_RETRY_MS / 2)
    expect(await XPostsService.examples()).toBeNull()

    vi.setSystemTime(start + EXAMPLES_VIEW_RETRY_MS + 1)
    expect((await XPostsService.examples())?.posts).toMatchObject([{ id: post.id }])
  } finally {
    vi.useRealTimers()
  }
})

it("catches up in the background with a change another instance saved but couldn't share", async () => {
  const { db } = await useTestDatabase()
  await db.insert(posts).values(post)
  const before = await XPostsService.examples()
  expect(before?.posts).toHaveLength(1)

  // Another instance blocked the post and bumped the revision, then its copy never reached Redis.
  await db.insert(blocks).values({ kind: "post", key: post.id })
  await db.update(revisions).set({ revision: 1 }).where(eq(revisions.record, "examples"))
  await store.setHashField(
    SOURCE_STAMPS_KEY,
    `${CHANGE_MARKER_PREFIX}${CHANGE_RECORDS.examples}`,
    "1",
  )

  clock.now += STAMPS_CHECK_INTERVAL_MS
  expect(await XPostsService.examples()).toBe(before)
  await vi.waitFor(async () => {
    expect(await XPostsService.examples()).toMatchObject({ posts: [] })
  })
  // The copy it rebuilt is shared too, so a fresh instance starts from it.
  expect(await store.get(EXAMPLES_VIEW_KEY)).toMatchObject({ revision: 1 })
})
