import { asc, isNull } from "drizzle-orm"
import { z } from "zod"

import type { Connection } from "../db/client"
import { blocks, discoveryRuns, graphPins, posts, revisions, seenPosts } from "../db/schema"
import { hnKey } from "./hn-posts"
import { scoreOf, type PostContent } from "./post"

/** The post id an app-made link ends with. */
const idOf = (url: string) => url.split(/\/|\?id=/).at(-1) ?? ""

/** The handle or DID in an X or Bluesky post's link. */
const linkAuthor = (url: string) =>
  /^https:\/\/(?:x\.com|bsky\.app\/profile)\/([^/]+)/.exec(url)?.[1]?.toLowerCase() ?? ""

const keptSchema = z.object({
  url: z.string(),
  alt: z.string(),
  model: z.string(),
  modelName: z.string(),
  category: z.string(),
  pOutput: z.number(),
  foundAt: z.string(),
  likes: z.number().optional(),
  source: z.literal("hn").optional(),
  author: z.string().optional(),
  points: z.number().optional(),
})

const runSchema = z.object({
  at: z.string(),
  source: z.enum(["search", "submitted"]),
  model: z.string().optional(),
  searches: z.number(),
  candidates: z.number(),
  screened: z.number(),
  accepted: z.number(),
  errors: z.number(),
})

const recordSchema = z.object({
  posts: z.array(z.unknown()),
  seen: z.array(z.string()).default([]),
  filters: z.number().default(0),
  blockedPosts: z.array(z.string()).default([]),
  blockedAuthors: z.array(z.string()).default([]),
  runs: z.array(runSchema).default([]),
})

const examplesSchema = z.object({
  fetchedAt: z.string(),
  payload: z.object({
    posts: z.array(z.object({ id: z.string(), source: z.string(), postedAt: z.string() }).loose()),
    dropped: z.array(z.object({ url: z.string(), reason: z.string() })).default([]),
  }),
})

/** What Redis held: the discovery record, the page's examples with each post's content, the pins. */
export type RedisExamples = {
  record: unknown
  examples: unknown
  pins: Record<string, unknown> | null
}

export type CopyReport = {
  posts: number
  /** Posts the record held twice; the first is copied. */
  duplicates: number
  loaded: number
  unreadable: Array<string>
  blockedPosts: number
  blockedAuthors: number
  seen: number
  runs: number
  pins: number
  alreadyCopied: boolean
}

function readJson(value: unknown): unknown {
  if (typeof value !== "string") return value
  try {
    return JSON.parse(value)
  } catch {
    return null
  }
}

/** Each tab's pins. A tab whose pins can't be read is left to the pins in code, as the app does. */
function readPins(raw: Record<string, unknown> | null) {
  return Object.entries(raw ?? {}).flatMap(([tab, value]) => {
    const models = z.array(z.string()).safeParse(readJson(value))
    return models.success ? [{ tab, models: models.data }] : []
  })
}

/** The rows Neon gets from what Redis held. Posts loaded only on the page come with their content. */
export function rowsFromRedis(redis: RedisExamples) {
  const record = recordSchema.parse(redis.record)
  const examples = redis.examples == null ? null : examplesSchema.parse(redis.examples)
  const contents = new Map(examples?.payload.posts.map((post) => [post.id, post]) ?? [])
  const reasons = new Map(examples?.payload.dropped.map((drop) => [drop.url, drop.reason]) ?? [])

  const unreadable: Array<string> = []
  const ids = new Set<string>()
  let duplicates = 0
  const postRows = record.posts.flatMap((raw) => {
    const parsed = keptSchema.safeParse(raw)
    if (!parsed.success) {
      unreadable.push(JSON.stringify(raw).slice(0, 200))
      return []
    }
    const post = parsed.data
    const hn = post.source === "hn"
    const id = hn ? hnKey(idOf(post.url)) : idOf(post.url)
    if (ids.has(id)) {
      duplicates++
      return []
    }
    ids.add(id)
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the page's copy, as the app saved it
    const content = (contents.get(id) ?? null) as PostContent | null
    const source = hn ? "hn" : post.url.startsWith("https://bsky.app/") ? "bluesky" : "x"
    return [
      {
        id,
        source,
        url: post.url,
        authorKey: hn ? hnKey((post.author ?? "").toLowerCase()) : linkAuthor(post.url),
        authorHandle: content?.source === "bluesky" ? content.author.handle.toLowerCase() : null,
        model: post.model,
        modelName: post.modelName,
        category: post.category,
        alt: post.alt,
        pOutput: post.pOutput,
        // The page's copy has the counts from its last load; the record, those from discovery.
        score: content ? scoreOf(content) : ((hn ? post.points : post.likes) ?? 0),
        postedAt: content?.postedAt ?? null,
        foundAt: post.foundAt,
        content,
        loadedAt: content ? (examples?.fetchedAt ?? null) : null,
        checkedAt: examples?.fetchedAt ?? null,
        lastError: content ? null : (reasons.get(post.url) ?? null),
      },
    ]
  })

  return {
    posts: postRows,
    duplicates,
    unreadable,
    blocks: [
      ...record.blockedPosts.map((key) => ({ kind: "post", key })),
      ...record.blockedAuthors.map((key) => ({ kind: "author", key: key.toLowerCase() })),
    ],
    seen: record.seen.map((id) => ({ id, questions: record.filters })),
    runs: record.runs.map((run) => ({ ...run, model: run.model ?? null })),
    pins: readPins(redis.pins),
  }
}

/**
 * Copies what Redis held into Neon in one transaction, once: when Neon already has the copy, it
 * writes nothing. Until the revisions are there, the app treats Neon as not migrated.
 */
export async function copyToDatabase(
  connection: Connection,
  redis: RedisExamples,
  { dryRun = false } = {},
): Promise<CopyReport> {
  const rows = rowsFromRedis(redis)
  const { db } = connection
  const copied = await db.select().from(revisions)
  const report: CopyReport = {
    posts: rows.posts.length,
    duplicates: rows.duplicates,
    loaded: rows.posts.filter((post) => post.content != null).length,
    unreadable: rows.unreadable,
    blockedPosts: rows.blocks.filter((block) => block.kind === "post").length,
    blockedAuthors: rows.blocks.filter((block) => block.kind === "author").length,
    seen: rows.seen.length,
    runs: rows.runs.length,
    pins: rows.pins.length,
    alreadyCopied: copied.length > 0,
  }
  // Once copied, Neon is the record: a block removed since must stay removed.
  if (dryRun || report.alreadyCopied) return report

  const inserts = [
    rows.posts.length > 0 ? db.insert(posts).values(rows.posts).onConflictDoNothing() : null,
    rows.blocks.length > 0 ? db.insert(blocks).values(rows.blocks).onConflictDoNothing() : null,
    rows.seen.length > 0 ? db.insert(seenPosts).values(rows.seen).onConflictDoNothing() : null,
    rows.runs.length > 0 ? db.insert(discoveryRuns).values(rows.runs) : null,
    rows.pins.length > 0 ? db.insert(graphPins).values(rows.pins).onConflictDoNothing() : null,
  ].filter((query) => query != null)
  // A second copy run at the same time fails here, whole, rather than adding its rows twice.
  await connection.atomic([
    db.insert(revisions).values([
      { record: "examples", revision: 1 },
      { record: "graph-pins", revision: 1 },
    ]),
    ...inserts,
  ])
  return report
}

/**
 * What Redis held, built back from Neon, for rolling back to a build before it. Gone posts are left
 * out: a build before Neon would only fail to load them.
 */
export async function redisFromDatabase(connection: Connection) {
  const { db } = connection
  const [kept, blockRows, seen, runs, pins] = await connection.atomic([
    db.select().from(posts).where(isNull(posts.goneAt)).orderBy(asc(posts.foundAt)),
    db.select().from(blocks),
    db.select().from(seenPosts),
    db.select().from(discoveryRuns).orderBy(asc(discoveryRuns.id)),
    db.select().from(graphPins),
  ])
  const filters = Math.max(0, ...seen.map((row) => row.questions))

  return {
    record: {
      posts: kept.map((post) => {
        const { url, alt, model, modelName, category, pOutput, foundAt } = post
        const standing =
          post.source === "hn"
            ? { source: "hn", author: post.authorKey.replace(/^hn:/, ""), points: post.score }
            : { likes: post.score }
        return { url, alt, model, modelName, category, pOutput, foundAt, ...standing }
      }),
      seen: seen.filter((row) => row.questions === filters).map((row) => row.id),
      filters,
      blockedPosts: blockRows.filter((row) => row.kind === "post").map((row) => row.key),
      blockedAuthors: blockRows.filter((row) => row.kind === "author").map((row) => row.key),
      runs: runs.map(({ id: _id, trending: _trending, model, ...run }) => ({
        ...run,
        ...(model ? { model } : {}),
      })),
    },
    pins: Object.fromEntries(pins.map((row) => [row.tab, JSON.stringify(row.models)])),
  }
}
