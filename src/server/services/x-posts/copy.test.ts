import { fc, it } from "@fast-check/vitest"
import { eq } from "drizzle-orm"
import { beforeEach, expect } from "vitest"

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

type Kept = {
  kind: "x" | "bluesky" | "hn"
  author: string
  alt: string
  model: string
  modelName: string
  category: string
  pOutput: number
  count: number
  loadedCount: number | null
}

const keptArb = fc.record({
  kind: fc.constantFrom("x", "bluesky", "hn"),
  author: fc.stringMatching(/^[A-Za-z][A-Za-z0-9_]{0,14}$/),
  alt: fc.string(),
  model: fc.constantFrom("veo-3-1", "kling-2-5", "gpt-image-1"),
  modelName: fc.string(),
  category: fc.constantFrom("video", "image", "coding"),
  // A real column keeps about 7 digits; discovery's probabilities have far fewer.
  pOutput: fc.integer({ min: 0, max: 1000 }).map((thousandths) => thousandths / 1000),
  count: fc.nat({ max: 100_000 }),
  loadedCount: fc.option(fc.nat({ max: 100_000 })),
}) satisfies fc.Arbitrary<Kept>

const FOUND = Date.parse("2026-01-01T00:00:00.000Z")

/** A Redis record of kept posts, the page's copy of the ones it loaded, and the rest Redis held. */
const redisArb = fc
  .record({
    kept: fc.array(keptArb, { maxLength: 8 }),
    order: fc.uniqueArray(fc.nat({ max: 10_000 }), { minLength: 8, maxLength: 8 }),
    duplicates: fc.array(fc.nat(), { maxLength: 2 }),
    junk: fc.array(fc.record({ url: fc.string() }), { maxLength: 2 }),
    pagePublished: fc.boolean(),
    seen: fc.uniqueArray(fc.stringMatching(/^\d{5,19}$/), { maxLength: 4 }),
    filters: fc.nat({ max: 9 }),
    blockedPosts: fc.uniqueArray(fc.stringMatching(/^\d{5,19}$/), { maxLength: 3 }),
    blockedAuthors: fc.uniqueArray(fc.stringMatching(/^[A-Za-z][A-Za-z0-9.]{0,20}$/), {
      maxLength: 3,
      selector: (author) => author.toLowerCase(),
    }),
    runs: fc.array(
      fc.record(
        {
          at: fc.constant("2026-12-01T06:00:00.000Z"),
          source: fc.constantFrom("search", "submitted"),
          model: fc.constantFrom("veo-3-1", "kling-2-5"),
          searches: fc.nat(99),
          candidates: fc.nat(99),
          screened: fc.nat(99),
          accepted: fc.nat(99),
          errors: fc.nat(99),
        },
        {
          requiredKeys: [
            "at",
            "source",
            "searches",
            "candidates",
            "screened",
            "accepted",
            "errors",
          ],
        },
      ),
      { maxLength: 3 },
    ),
    pins: fc.dictionary(
      fc.constantFrom("video", "image", "coding"),
      fc.oneof(
        fc.array(fc.constantFrom("veo-3-1", "kling-2-5")).map((models) => JSON.stringify(models)),
        fc.constant("not json"),
      ),
    ),
  })
  .map((generated) => {
    const entries = generated.kept.map((post, index) => {
      const key = String(2059000000000000000n + BigInt(index))
      const url = {
        x: `https://x.com/${post.author}/status/${key}`,
        bluesky: `https://bsky.app/profile/did:plc:${post.author.toLowerCase()}/post/3n${index}`,
        hn: `https://news.ycombinator.com/item?id=${49928566 + index}`,
      }[post.kind]
      const id = { x: key, bluesky: `3n${index}`, hn: `hn:${49928566 + index}` }[post.kind]
      const foundAt = new Date(FOUND + (generated.order[index] ?? 0) * 60_000).toISOString()
      const { alt, model, modelName, category, pOutput } = post
      const fields = { url, alt, model, modelName, category, pOutput, foundAt }
      const record =
        post.kind === "hn"
          ? { ...fields, source: "hn" as const, author: post.author, points: post.count }
          : { ...fields, likes: post.count }
      const shown =
        post.loadedCount == null ? null : { id, url, source: post.kind, postedAt: foundAt }
      const content =
        shown &&
        (post.kind === "hn"
          ? { ...shown, points: post.loadedCount }
          : { ...shown, likes: post.loadedCount, author: { handle: post.author } })
      return { post, record, content }
    })
    const duplicates = generated.duplicates.flatMap((index) => {
      const first = entries[index % Math.max(entries.length, 1)]
      return first ? [{ ...first.record, alt: "a later copy" }] : []
    })
    const held = {
      record: {
        posts: [...entries.map(({ record }) => record), ...duplicates, ...generated.junk],
        seen: generated.seen,
        filters: generated.filters,
        blockedPosts: generated.blockedPosts,
        blockedAuthors: generated.blockedAuthors,
        runs: generated.runs,
      },
      examples: generated.pagePublished
        ? {
            fetchedAt: "2026-12-01T06:05:00.000Z",
            payload: { posts: entries.flatMap(({ content }) => (content ? [content] : [])) },
          }
        : null,
      pins: generated.pins,
    }
    return { held, entries, duplicates: duplicates.length, junk: generated.junk.length }
  })

/** The lists Neon keeps in no particular order, sorted. */
const unordered = <Held extends Record<"seen" | "blockedPosts" | "blockedAuthors", Array<string>>>(
  record: Held,
) => ({
  ...record,
  seen: record.seen.toSorted(),
  blockedPosts: record.blockedPosts.toSorted(),
  blockedAuthors: record.blockedAuthors.toSorted(),
})

it.prop([redisArb], { numRuns: 20 })(
  "builds back from Neon what Redis held, with the counts the page last loaded, and again from that",
  async ({ held, entries, duplicates, junk }) => {
    let { connection: database } = await useTestDatabase({ copied: false })
    const report = await copyToDatabase(database, held)
    expect(report).toMatchObject({ posts: entries.length, duplicates })
    expect(report.unreadable).toHaveLength(junk)

    const rolledBack = await redisFromDatabase(database)
    expect(unordered(rolledBack.record)).toEqual(
      unordered({
        posts: entries
          .map(({ record, post }) => {
            const count = held.examples ? (post.loadedCount ?? post.count) : post.count
            return "author" in record
              ? { ...record, author: record.author.toLowerCase(), points: count }
              : { ...record, likes: count }
          })
          .toSorted((left, right) => left.foundAt.localeCompare(right.foundAt)),
        seen: held.record.seen,
        // With nothing seen, there's no filters version left to keep.
        filters: held.record.seen.length > 0 ? held.record.filters : 0,
        blockedPosts: held.record.blockedPosts,
        blockedAuthors: held.record.blockedAuthors.map((key) => key.toLowerCase()),
        runs: held.record.runs,
      }),
    )
    expect(rolledBack.pins).toEqual(
      Object.fromEntries(Object.entries(held.pins).filter(([, models]) => models !== "not json")),
    )

    ;({ connection: database } = await useTestDatabase({ copied: false }))
    await copyToDatabase(database, { ...rolledBack, examples: null })
    expect(await redisFromDatabase(database)).toEqual(rolledBack)
  },
  30_000,
)
