import { eq, sql } from "drizzle-orm"
import { beforeEach, expect, it, vi } from "vitest"

import { MemoryStore, SourceCache } from "../cache/cache"
import { database, useDatabase, type Database } from "../db/client"
import { posts, revisions } from "../db/schema"
import { useTestDatabase } from "../db/test-database"
import { XPostsService } from "./index"
import { refreshPosts } from "./refresh"
import { forgetView } from "./view"
import { PostGoneError, type XPost } from "./x-posts"

/** What X answers for each post id: the post, or the error its load throws. */
const answers = new Map<string, XPost | Error>()
let cache = new SourceCache(new MemoryStore())
let db: Database

vi.mock("../cache/cache", async (original) => ({
  ...(await original<typeof import("../cache/cache")>()),
  sharedSourceCache: () => cache,
}))

vi.mock("./x-posts", async (original) => ({
  ...(await original<typeof import("./x-posts")>()),
  loadPost: async (id: string) => {
    const answer = answers.get(id)
    if (!answer) throw new Error(`No answer for ${id}`)
    if (answer instanceof Error) throw answer
    return answer
  },
}))

const NOW = Date.parse("2026-12-01T06:00:00.000Z")

function xPost(id: string, likes: number): XPost {
  return {
    source: "x",
    id,
    url: `https://x.com/maker/status/${id}`,
    author: { name: "Maker", handle: "maker", avatarUrl: "" },
    text: "",
    postedAt: "2026-11-30T00:00:00.000Z",
    likes,
    media: [],
  }
}

function row(id: string, extra: Partial<typeof posts.$inferInsert> = {}) {
  const content = xPost(id, 10)
  return {
    id,
    source: "x",
    url: content.url,
    authorKey: `maker${id}`,
    model: "veo-3-1",
    modelName: "Veo 3.1",
    category: "video",
    alt: "",
    pOutput: 0.9,
    score: 10,
    postedAt: content.postedAt,
    foundAt: "2026-11-30T00:00:00.000Z",
    content,
    ...extra,
  }
}

const revision = async () =>
  (await db.select().from(revisions).where(eq(revisions.record, "examples")))[0]?.revision

beforeEach(async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {})
  answers.clear()
  cache = new SourceCache(new MemoryStore())
  forgetView()
  ;({ db } = await useTestDatabase())
})

it("takes new like counts, and rebuilds the examples once", async () => {
  await db.insert(posts).values([row("1"), row("2")])
  answers.set("1", xPost("1", 50))
  answers.set("2", xPost("2", 10))

  expect(await XPostsService.refresh("all")).toMatchObject({ checked: 2, updated: 1, unchanged: 1 })

  expect(
    await db.select({ id: posts.id, score: posts.score }).from(posts).orderBy(posts.id),
  ).toEqual([
    { id: "1", score: 50 },
    { id: "2", score: 10 },
  ])
  expect(await revision()).toBe(1)
  expect((await XPostsService.examples())?.posts).toMatchObject([
    { id: "1", likes: 50 },
    { id: "2" },
  ])
})

it("leaves the examples alone when nothing changed", async () => {
  await db.insert(posts).values(row("1"))
  answers.set("1", xPost("1", 10))

  expect(await XPostsService.refresh("all")).toMatchObject({ updated: 0, unchanged: 1 })
  expect(await revision()).toBe(0)
})

it("hides a post only once X says it's gone twice in a row, and keeps it through a failure", async () => {
  await db.insert(posts).values(row("1"))

  answers.set("1", new PostGoneError("1"))
  expect(await XPostsService.refresh("all")).toMatchObject({ goneSignals: 1, gone: 0 })
  answers.set("1", new Error("X returned 500"))
  expect(await XPostsService.refresh("all")).toMatchObject({ failed: 1, gone: 0 })
  answers.set("1", new PostGoneError("1"))
  expect(await XPostsService.refresh("all")).toMatchObject({ goneSignals: 1, gone: 0 })
  expect((await XPostsService.examples())?.posts).toHaveLength(1)

  expect(await XPostsService.refresh("all")).toMatchObject({ gone: 1 })
  const [stored] = await db.select().from(posts)
  expect(stored).toMatchObject({ content: null, goneSignals: 2 })
  expect(stored?.goneAt).not.toBeNull()
  expect((await XPostsService.examples())?.posts).toEqual([])
})

it("counts many posts gone at once as X failing, not as the posts going", async () => {
  const ids = Array.from({ length: 8 }, (_, index) => String(index + 1))
  await db.insert(posts).values(ids.map((id) => row(id, { goneSignals: 1 })))
  for (const id of ids) answers.set(id, new PostGoneError(id))

  expect(await XPostsService.refresh("all")).toMatchObject({ failed: 8, gone: 0, goneSignals: 0 })
  expect(await db.select({ goneSignals: posts.goneSignals }).from(posts)).toEqual(
    ids.map(() => ({ goneSignals: 0 })),
  )
})

it("stops asking X once it refuses, and says how many posts it skipped", async () => {
  const ids = Array.from({ length: 12 }, (_, index) => String(index + 1))
  await db.insert(posts).values(ids.map((id) => row(id)))
  for (const id of ids) answers.set(id, new Error("X returned 429"))

  const report = await XPostsService.refresh("all")
  expect(report.checked).toBe(0)
  expect(report.skipped).toBe(12)
})

it("loads a post that was never loaded first, and checks only recent ones twice a day", async () => {
  await db
    .insert(posts)
    .values([
      row("1", { content: null }),
      row("2", { postedAt: "2026-10-01T00:00:00.000Z" }),
      row("3"),
    ])
  answers.set("1", xPost("1", 5))
  answers.set("3", xPost("3", 10))

  expect(await refreshPosts("recent", NOW)).toMatchObject({ checked: 2, updated: 1, unchanged: 1 })
  expect((await XPostsService.examples())?.posts.map((post) => post.id)).toEqual(["2", "3", "1"])
})

it("takes the count a post's content shows as its score, even when the content is the same", async () => {
  await db.insert(posts).values(row("1", { score: 3 }))
  answers.set("1", xPost("1", 10))

  expect(await XPostsService.refresh("all")).toMatchObject({ updated: 1, unchanged: 0 })
  expect(await db.select({ score: posts.score }).from(posts)).toEqual([{ score: 10 }])
  expect(await revision()).toBe(1)
})

it("saves every change and the revision in one transaction, so a failure saves none of them", async () => {
  const ids = Array.from({ length: 60 }, (_, index) => String(index + 1))
  await db.insert(posts).values(ids.map((id) => row(id)))
  for (const id of ids) answers.set(id, xPost(id, 99))
  const connection = database()
  if (!connection) throw new Error("No test database")
  let transactions = 0
  useDatabase({
    db: connection.db,
    // Each transaction fails at its end, after every write in it ran.
    atomic: async (queries) => {
      transactions++
      await connection.atomic([...queries, connection.db.execute(sql`select 1 / 0`)])
      throw new Error("The transaction should have failed")
    },
  })

  await expect(XPostsService.refresh("all")).rejects.toThrow("select 1 / 0")
  useDatabase(connection)
  expect(transactions).toBe(1)
  expect(await revision()).toBe(0)
  expect(await db.select({ score: posts.score }).from(posts).where(eq(posts.score, 99))).toEqual([])
})

it("keeps a Bluesky post and a Hacker News story their sites answer with in a shape it can't read", async () => {
  const blueskyUrl = "https://bsky.app/profile/did:plc:artist/post/3n3kgrlewxc2a"
  const hnUrl = "https://news.ycombinator.com/item?id=49928566"
  await db.insert(posts).values([
    row("3n3kgrlewxc2a", {
      source: "bluesky",
      url: blueskyUrl,
      content: { ...xPost("3n3kgrlewxc2a", 10), source: "bluesky", url: blueskyUrl },
    }),
    row("hn:49928566", {
      source: "hn",
      url: hnUrl,
      content: { source: "hn", id: "hn:49928566", url: hnUrl, points: 10 },
    }),
  ])
  vi.stubGlobal("fetch", async (url: string) =>
    url.includes("getPosts")
      ? Response.json({ posts: [{ uri: "at://did:plc:artist/app.bsky.feed.post/3n3kgrlewxc2a" }] })
      : Response.json({ hits: [{ objectID: "49928566" }] }),
  )
  try {
    for (let run = 0; run < 3; run++) {
      expect(await XPostsService.refresh("all")).toMatchObject({
        failed: 2,
        goneSignals: 0,
        gone: 0,
      })
    }
    expect(await db.select({ goneSignals: posts.goneSignals }).from(posts)).toEqual([
      { goneSignals: 0 },
      { goneSignals: 0 },
    ])

    vi.stubGlobal("fetch", async (url: string) =>
      url.includes("getPosts") ? Response.json({ posts: [] }) : Response.json({ hits: [] }),
    )
    expect(await XPostsService.refresh("all")).toMatchObject({ goneSignals: 2 })
  } finally {
    vi.unstubAllGlobals()
  }
})
