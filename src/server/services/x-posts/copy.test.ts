import { eq } from "drizzle-orm"
import { beforeEach, expect, it } from "vitest"

import type { Connection } from "../db/client"
import { blocks, graphPins, posts, revisions } from "../db/schema"
import { useTestDatabase } from "../db/test-database"
import { copyToDatabase, redisFromDatabase } from "./copy"

let connection: Connection

beforeEach(async () => {
  ;({ connection } = await useTestDatabase({ copied: false }))
})

const kept = {
  alt: "",
  model: "veo-3-1",
  modelName: "Veo 3.1",
  category: "video",
  pOutput: 0.9,
  foundAt: "2026-11-30T00:00:00.000Z",
}
const xUrl = "https://x.com/maker/status/2059000000000000001"
const blueskyUrl = "https://bsky.app/profile/did:plc:artist/post/3n3kgrlewxc2a"
const hnUrl = "https://news.ycombinator.com/item?id=49928566"
const unloadedUrl = "https://x.com/i/status/2059000000000000002"

const redis = {
  record: {
    posts: [
      { ...kept, url: xUrl, likes: 40 },
      { ...kept, url: blueskyUrl, likes: 12 },
      { ...kept, url: hnUrl, source: "hn", author: "Alstonite", points: 30, category: "coding" },
      { ...kept, url: unloadedUrl, likes: 9 },
      { ...kept, url: xUrl, likes: 40 },
      { url: "not a post" },
    ],
    seen: ["2059000000000000009"],
    filters: 5,
    blockedPosts: ["2059000000000000008"],
    blockedAuthors: ["Spammer"],
    runs: [
      {
        at: "2026-12-01T06:00:00.000Z",
        source: "search",
        searches: 3,
        candidates: 2,
        screened: 2,
        accepted: 1,
        errors: 0,
      },
    ],
  },
  examples: {
    fetchedAt: "2026-12-01T06:05:00.000Z",
    payload: {
      groups: [],
      posts: [
        {
          source: "x",
          id: "2059000000000000001",
          url: xUrl,
          postedAt: "2026-11-29T00:00:00.000Z",
          // Loaded since discovery, which saw 40.
          likes: 55,
        },
        {
          source: "bluesky",
          id: "3n3kgrlewxc2a",
          url: blueskyUrl,
          postedAt: "2026-11-29T00:00:00.000Z",
          author: { name: "Artist", handle: "Artist.bsky.social", avatarUrl: "" },
          likes: 12,
        },
        {
          source: "hn",
          id: "hn:49928566",
          url: hnUrl,
          postedAt: "2026-11-29T00:00:00.000Z",
          points: 30,
        },
      ],
      dropped: [{ url: unloadedUrl, reason: "X returned 503" }],
    },
  },
  pins: { video: JSON.stringify(["veo-3-1"]), image: "not json either" },
}

it("copies the posts with the content the page held, and the rest of what Redis held", async () => {
  const { db } = connection
  const report = await copyToDatabase(connection, redis)

  expect(report).toMatchObject({
    posts: 4,
    duplicates: 1,
    loaded: 3,
    blockedPosts: 1,
    blockedAuthors: 1,
    seen: 1,
    runs: 1,
    pins: 1,
    alreadyCopied: false,
  })
  expect(report.unreadable).toHaveLength(1)
  expect(
    await db
      .select({
        id: posts.id,
        source: posts.source,
        authorKey: posts.authorKey,
        authorHandle: posts.authorHandle,
        score: posts.score,
        lastError: posts.lastError,
      })
      .from(posts)
      .orderBy(posts.score),
  ).toEqual([
    {
      id: "2059000000000000002",
      source: "x",
      authorKey: "i",
      authorHandle: null,
      score: 9,
      lastError: "X returned 503",
    },
    {
      id: "3n3kgrlewxc2a",
      source: "bluesky",
      authorKey: "did:plc:artist",
      authorHandle: "artist.bsky.social",
      score: 12,
      lastError: null,
    },
    {
      id: "hn:49928566",
      source: "hn",
      authorKey: "hn:alstonite",
      authorHandle: null,
      score: 30,
      lastError: null,
    },
    {
      id: "2059000000000000001",
      source: "x",
      authorKey: "maker",
      authorHandle: null,
      score: 55,
      lastError: null,
    },
  ])
  expect(await db.select({ key: blocks.key }).from(blocks).orderBy(blocks.key)).toEqual([
    { key: "2059000000000000008" },
    { key: "spammer" },
  ])
  expect(await db.select().from(graphPins)).toEqual([{ tab: "video", models: ["veo-3-1"] }])
  expect(await db.select().from(revisions).orderBy(revisions.record)).toEqual([
    { record: "examples", revision: 1 },
    { record: "graph-pins", revision: 1 },
  ])
})

it("changes nothing when it runs again, even a block removed since, or in a dry run", async () => {
  expect(await copyToDatabase(connection, redis, { dryRun: true })).toMatchObject({ posts: 4 })
  expect(await connection.db.select().from(posts)).toEqual([])

  await copyToDatabase(connection, redis)
  // Unblocked after the copy: running it again mustn't block it again.
  await connection.db.delete(blocks).where(eq(blocks.key, "spammer"))
  const before = await redisFromDatabase(connection)
  expect(await copyToDatabase(connection, redis)).toMatchObject({ alreadyCopied: true })
  expect(await redisFromDatabase(connection)).toEqual(before)
})

it("builds back what Redis held, for rolling back", async () => {
  await copyToDatabase(connection, redis)
  const { record, pins } = await redisFromDatabase(connection)

  const [x, bluesky, hn, unloaded] = redis.record.posts
  expect(record).toEqual({
    ...redis.record,
    // Hacker News usernames are kept lowercased, as the block list reads them.
    posts: [{ ...x, likes: 55 }, bluesky, { ...hn, author: "alstonite" }, unloaded],
    blockedAuthors: ["spammer"],
  })
  expect(pins).toEqual({ video: JSON.stringify(["veo-3-1"]) })
})
