import { isDeepStrictEqual } from "node:util"

import { fc, it } from "@fast-check/vitest"
import { eq, sql } from "drizzle-orm"
import { afterEach, beforeEach, expect, vi } from "vitest"

import { MemoryStore, SourceCache, useSourceCache } from "../cache/cache"
import { database, useDatabase, type Database } from "../db/client"
import { blocks, posts, revisions } from "../db/schema"
import { useTestDatabase } from "../db/test-database"
import { XPostsService } from "./index"
import { xStatus } from "./test-network"
import { forgetView } from "./view"
import type { XPost } from "./x-posts"

/** How FxTwitter and X answer for a post. In "still up", X embeds a post FxTwitter can't find. */
type XAnswer =
  | { kind: "post"; post: XPost }
  | { kind: "gone"; as: "deleted" | "private" }
  | { kind: "failed"; as: "500" | "unreadable" | "still up" }
  | { kind: "refused" }

const answers = new Map<string, XAnswer>()
/** The ids X was asked for, in order. */
const asked: Array<string> = []
let db: Database

const NOW = Date.parse("2026-12-01T06:00:00.000Z")
const DAY_MS = 24 * 60 * 60 * 1000
const RECENT = "2026-11-30T00:00:00.000Z"
const OLD = "2026-10-01T00:00:00.000Z"

function xPost(id: string, likes: number, postedAt = RECENT): XPost {
  return {
    source: "x",
    id,
    url: `https://x.com/maker/status/${id}`,
    author: { name: "Maker", handle: "maker", avatarUrl: "https://pbs.twimg.com/a_bigger.jpg" },
    text: "",
    postedAt,
    likes,
    media: [],
    quote: null,
  }
}

const status = (code: number) => new Response("", { status: code })

function answerX(link: string) {
  const url = new URL(link)
  const fromX = url.host === "publish.x.com"
  const id = (fromX ? url.searchParams.get("url") : url.pathname)?.split("/").at(-1) ?? ""
  const answer = answers.get(id)
  if (!answer) throw new Error(`No answer for ${id}`)
  if (fromX) {
    if (answer.kind !== "gone") return Response.json({})
    return status(answer.as === "private" ? 403 : 404)
  }
  asked.push(id)
  if (answer.kind === "refused") return status(429)
  if (answer.kind === "gone") return status(answer.as === "private" ? 401 : 404)
  if (answer.kind === "failed") {
    if (answer.as === "unreadable") return Response.json({ status: { id } })
    return status(answer.as === "500" ? 500 : 404)
  }
  const { likes, postedAt } = answer.post
  return Response.json({
    status: { ...xStatus(id, { likes }), created_timestamp: Date.parse(postedAt) / 1000 },
  })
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

async function fresh() {
  answers.clear()
  asked.length = 0
  useSourceCache(new SourceCache(new MemoryStore()))
  forgetView()
  ;({ db } = await useTestDatabase())
}

beforeEach(async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(NOW)
  vi.stubGlobal("fetch", async (url: string) => answerX(url))
  await fresh()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  useSourceCache(undefined)
})

/** What X says of one post in one run: here with these likes, or the same as last time, or not. */
type Signal =
  | { kind: "alive"; likes: number | "same" }
  | { kind: "gone"; as: "deleted" | "private" }
  | { kind: "failed"; as: "500" | "unreadable" | "still up" }
  | { kind: "refused" }

const signalArb: fc.Arbitrary<Signal> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant("alive"),
      likes: fc.oneof(fc.constant("same"), fc.nat(99)),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant("gone"),
      as: fc.constantFrom("deleted", "private"),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant("failed"),
      as: fc.constantFrom("500", "unreadable", "still up"),
    }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("refused") }) },
)

const storedArb = fc.record({
  likes: fc.nat(99),
  /** A score the content doesn't show, as discovery's count before the first load. */
  score: fc.option(fc.nat(99), { freq: 3 }),
  loaded: fc.oneof({ weight: 4, arbitrary: fc.constant(true) }, fc.constant(false)),
  recent: fc.boolean(),
  goneSignals: fc.constantFrom(0, 0, 1),
  blocked: fc.oneof({ weight: 9, arbitrary: fc.constant(false) }, fc.constant(true)),
})

const scenarioArb = fc.array(storedArb, { minLength: 1, maxLength: 12 }).chain((stored) =>
  fc.record({
    stored: fc.constant(stored),
    runs: fc.array(
      fc.record({
        scope: fc.constantFrom("all", "recent"),
        signals: fc.oneof(
          { weight: 4, arbitrary: fc.tuple(...stored.map(() => signalArb)) },
          // X answering every post as gone at once.
          fc.constant(stored.map((): Signal => ({ kind: "gone", as: "deleted" }))),
        ),
      }),
      { minLength: 1, maxLength: 4 },
    ),
  }),
)

type Stored = typeof posts.$inferSelect

const likesOf = (content: unknown) =>
  typeof content === "object" && content != null && "likes" in content ? content.likes : 0

function answerTo(id: string, signal: Signal, stored: Stored, recent: boolean): XAnswer {
  if (signal.kind !== "alive") return signal
  const likes = signal.likes === "same" ? Number(likesOf(stored.content)) : signal.likes
  return { kind: "post", post: xPost(id, likes, recent ? RECENT : OLD) }
}

const shownColumns = (post?: Stored) => ({
  content: post?.content,
  score: post?.score,
  goneAt: post?.goneAt,
})

it.prop([scenarioArb], { numRuns: 25 })(
  "hides a post only after X says it's gone twice in a row, distrusts X saying many are gone at once, says when X fails every post, and moves the revision only when what the page shows changed",
  async ({ stored, runs }) => {
    await fresh()
    const ids = stored.map((_, index) => String(index + 1))
    const blocked = new Set(ids.filter((_, index) => stored[index]?.blocked))
    await db.insert(posts).values(
      stored.map((post, index) => {
        const id = String(index + 1)
        const postedAt = post.recent ? RECENT : OLD
        return row(id, {
          content: post.loaded ? xPost(id, post.likes, postedAt) : null,
          postedAt: post.loaded ? postedAt : null,
          score: post.score ?? post.likes,
          goneSignals: post.goneSignals,
        })
      }),
    )
    if (blocked.size > 0) {
      await db
        .insert(blocks)
        .values([...blocked].map((id) => ({ kind: "author", key: `maker${id}` })))
    }
    await XPostsService.examples()

    for (const { scope, signals } of runs) {
      const read = async () =>
        new Map((await db.select().from(posts)).map((post) => [post.id, post]))
      const before = await read()
      const revisionBefore = await revision()
      const signalOf = (id: string): Signal =>
        signals[Number(id) - 1] ?? { kind: "failed", as: "500" }
      answers.clear()
      asked.length = 0
      for (const [index, id] of ids.entries()) {
        const was = before.get(id)
        if (was) answers.set(id, answerTo(id, signalOf(id), was, stored[index]?.recent ?? true))
      }

      const report = await XPostsService.refresh(scope)
      const after = await read()

      const due = ids.filter((id) => {
        const was = before.get(id)
        if (!was || was.goneAt != null || blocked.has(id)) return false
        const recent = was.postedAt != null && Date.parse(was.postedAt) > NOW - 7 * DAY_MS
        return scope === "all" || recent || was.goneSignals > 0 || was.content == null
      })
      expect(new Set(asked).size).toBe(asked.length)
      for (const id of asked) expect(due).toContain(id)
      const refusal = asked.findIndex((id) => signalOf(id).kind === "refused")
      if (refusal === -1) expect(asked.toSorted()).toEqual(due.toSorted())
      else expect(asked.length - refusal - 1).toBeLessThan(4)
      if (asked.some((id) => before.get(id)?.content != null)) {
        for (const unloaded of due.filter((id) => before.get(id)?.content == null)) {
          expect(asked).toContain(unloaded)
        }
      }

      const answered = asked.filter((id) => signalOf(id).kind !== "refused")
      const saidGone = answered.filter((id) => signalOf(id).kind === "gone")
      const outage = saidGone.length >= 5 && saidGone.length > answered.length * 0.2
      const worked = answered.filter((id) => {
        const { kind } = signalOf(id)
        return kind === "alive" || (kind === "gone" && !outage)
      })
      expect(report).toMatchObject({
        checked: answered.length,
        skipped: due.length - answered.length,
      })
      expect(report.broken).toHaveLength(due.length >= 5 && worked.length === 0 ? 1 : 0)
      expect(
        report.updated + report.unchanged + report.failed + report.goneSignals + report.gone,
      ).toBe(report.checked)

      for (const id of ids) {
        const was = before.get(id)
        const now = after.get(id)
        const signal = signalOf(id)
        const answer = answers.get(id)
        if (!was || !now) throw new Error(`Post ${id} went missing`)
        if (!answered.includes(id)) {
          expect(now).toEqual(was)
        } else if (answer?.kind === "post") {
          const { likes } = answer.post
          expect(now).toMatchObject({ score: likes, goneSignals: 0, goneAt: null, failures: 0 })
          expect(now.content).toMatchObject({ likes })
        } else if (signal.kind === "gone" && !outage) {
          const inARow = was.goneSignals + 1
          expect(now.goneSignals).toBe(inARow)
          expect(now.goneAt != null).toBe(inARow >= 2)
          expect(now.content).toEqual(inARow >= 2 ? null : was.content)
        } else {
          expect(now).toMatchObject({ goneSignals: 0, goneAt: null, failures: was.failures + 1 })
          expect(now.content).toEqual(was.content)
        }
      }

      const changed = ids.some(
        (id) => !isDeepStrictEqual(shownColumns(before.get(id)), shownColumns(after.get(id))),
      )
      expect((await revision()) - (revisionBefore ?? 0)).toBe(changed ? 1 : 0)

      const showable = ids.filter((id) => {
        const now = after.get(id)
        return now?.goneAt == null && now?.content != null && !blocked.has(id)
      })
      expect((await XPostsService.examples())?.posts.map((post) => post.id).toSorted()).toEqual(
        showable.toSorted(),
      )
    }
  },
)

// Regression: f480604, a refresh saved in several transactions, so a failure kept changes the revision missed.
it("saves every change and the revision in one transaction, so a failure saves none of them", async () => {
  const ids = Array.from({ length: 60 }, (_, index) => String(index + 1))
  await db.insert(posts).values(ids.map((id) => row(id)))
  for (const id of ids) answers.set(id, { kind: "post", post: xPost(id, 99) })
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

// Regression: 74eb7a6, a post its site answered with in a shape this build can't read was hidden.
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
})
