import { isDeepStrictEqual } from "node:util"

import { and, eq, gt, inArray, isNull, or, sql } from "drizzle-orm"

import {
  CHANGE_RECORDS,
  GONE_AFTER,
  HN_AT_ONCE,
  MASS_GONE_MIN,
  MASS_GONE_SHARE,
  RECENT_MS,
  X_AT_ONCE,
} from "#/packages/contracts"

import { splitVersion } from "../usage/match"
import type { UsageCatalog } from "../usage/usage.types"
import { matcherFor } from "../usage/view"
import { requireDatabase } from "../db/client"
import { bumpRevision } from "../db/revisions"
import { posts } from "../db/schema"
import {
  blueskyPostRef,
  loadBlueskyPost,
  loadBlueskyPosts,
  POSTS_AT_ONCE,
  withDurations,
  type BlueskyPostRef,
} from "./bluesky"
import { hnItemId, loadHnPost, readHit, searchHnAnswers, type HnPost } from "./hn-posts"
import { blocklist } from "./shown"
import { messageOf, stepTally } from "./steps"
import { readBlockRows, selectBlocks, type PostContent } from "./store"
import { refreshView } from "./view"
import {
  leadMedia,
  loadPost,
  PostGoneError,
  withLeadAlt,
  type XPost,
  type XPostBody,
} from "./x-posts"

/** Every post, or only those posted in the last week plus any that may be gone. */
export type RefreshScope = "all" | "recent"

export type RefreshReport = {
  scope: RefreshScope
  checked: number
  updated: number
  unchanged: number
  failed: number
  /** Posts whose site said they're gone this run, not yet enough times to hide them. */
  goneSignals: number
  gone: number
  /** Posts not tried because X started refusing requests. */
  skipped: number
  errors: Array<string>
  /** Each site that failed every post asked of it. */
  broken: Array<string>
}

type Row = {
  id: string
  url: string
  source: string
  alt: string
  score: number
  content: PostContent | null
  goneSignals: number
}

type Outcome =
  | { kind: "loaded"; content: PostContent }
  | { kind: "gone"; error: string }
  | { kind: "failed"; error: string }

function chunks<T>(items: ReadonlyArray<T>, size: number) {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size),
  )
}

async function loadXPosts(rows: ReadonlyArray<Row>, outcomes: Map<string, Outcome>) {
  let refused = false
  const queue = [...rows]
  const worker = async () => {
    for (let row = queue.shift(); row && !refused; row = queue.shift()) {
      try {
        outcomes.set(row.id, {
          kind: "loaded",
          content: withLeadAlt(await loadPost(row.id), row.alt),
        })
      } catch (error) {
        if (error instanceof PostGoneError) {
          outcomes.set(row.id, { kind: "gone", error: error.message })
        } else if (messageOf(error).endsWith(" 429")) {
          refused = true
        } else {
          outcomes.set(row.id, { kind: "failed", error: messageOf(error) })
        }
      }
    }
  }
  await Promise.all(Array.from({ length: X_AT_ONCE }, worker))
}

/**
 * A post a batch answer left out is gone, unless the answer held it in a shape this build can't
 * read, or held something it couldn't tell apart, which might have been it.
 */
function missing(site: string, unreadable: boolean, unidentified: number): Outcome {
  if (unreadable)
    return {
      kind: "failed",
      error: `${site} answered with this post in a shape this build can't read`,
    }
  if (unidentified > 0)
    return {
      kind: "failed",
      error: `${site} answered with ${unidentified} posts this build can't read`,
    }
  return { kind: "gone", error: `${site} no longer answers with this post` }
}

/** Lengths kept from the last copy where the video is the same, measured again otherwise. */
async function keepDurations(body: XPostBody, stored: XPostBody | null | undefined) {
  const media = body.media.map((item) => {
    const known = stored?.media.find(
      (old) => old.videoUrl === item.videoUrl && old.durationMs != null,
    )
    return known ? { ...item, durationMs: known.durationMs } : item
  })
  const kept = { ...body, media }
  return media.some((item) => item.videoUrl && item.durationMs == null) ? withDurations(kept) : kept
}

async function blueskyContent(post: XPost, row: Row): Promise<PostContent> {
  const stored = row.content?.source === "bluesky" ? row.content : null
  const [body, quote] = await Promise.all([
    keepDurations(post, stored),
    post.quote ? keepDurations(post.quote, stored?.quote) : null,
  ])
  return withLeadAlt({ ...post, ...body, quote }, row.alt)
}

async function loadBluesky(rows: ReadonlyArray<Row>, outcomes: Map<string, Outcome>) {
  const byDid: Array<{ row: Row; ref: BlueskyPostRef }> = []
  const single: Array<Row> = []
  for (const row of rows) {
    const ref = blueskyPostRef(row.url)
    if (ref?.actor.startsWith("did:")) byDid.push({ row, ref })
    else single.push(row)
  }

  for (const batch of chunks(byDid, POSTS_AT_ONCE)) {
    try {
      const { found, unreadable, unidentified } = await loadBlueskyPosts(
        batch.map(({ ref }) => ref),
      )
      for (const { row } of batch) {
        const post = found.get(row.url)
        outcomes.set(
          row.id,
          post
            ? { kind: "loaded", content: await blueskyContent(post, row) }
            : missing("Bluesky", unreadable.has(row.url), unidentified),
        )
      }
    } catch (error) {
      for (const { row } of batch) outcomes.set(row.id, { kind: "failed", error: messageOf(error) })
    }
  }
  for (const row of single) {
    const ref = blueskyPostRef(row.url)
    try {
      if (!ref) throw new Error(`Not a Bluesky post link: ${row.url}`)
      outcomes.set(row.id, {
        kind: "loaded",
        content: withLeadAlt(await loadBlueskyPost(ref), row.alt),
      })
    } catch (error) {
      outcomes.set(row.id, { kind: "failed", error: messageOf(error) })
    }
  }
}

/** A story's points and text from Algolia, keeping the cover read from its site when it was found. */
async function loadHnStories(rows: ReadonlyArray<Row>, outcomes: Map<string, Outcome>) {
  const known = rows.flatMap((row) =>
    row.content?.source === "hn" ? [{ row, stored: row.content }] : [],
  )
  for (const batch of chunks(known, HN_AT_ONCE)) {
    try {
      const ids = batch.map(({ row }) => `story_${hnItemId(row.url)}`)
      const { hits, unreadable, unidentified } = await searchHnAnswers({
        tags: `story,(${ids.join(",")})`,
        hitsPerPage: String(batch.length),
      })
      const found = new Map(hits.map((hit) => [readHit(hit).url, readHit(hit)]))
      for (const { row, stored } of batch) {
        const story = found.get(row.url)
        outcomes.set(
          row.id,
          story
            ? { kind: "loaded", content: { ...story, cover: stored.cover } satisfies HnPost }
            : missing("Hacker News", unreadable.has(hnItemId(row.url) ?? ""), unidentified),
        )
      }
    } catch (error) {
      for (const { row } of batch) outcomes.set(row.id, { kind: "failed", error: messageOf(error) })
    }
  }

  for (const row of rows.filter((candidate) => candidate.content?.source !== "hn")) {
    try {
      const { cover, ...story } = await loadHnPost(row.url)
      if (!cover) throw new Error(`${story.site} has no preview image`)
      outcomes.set(row.id, {
        kind: "loaded",
        content: { ...story, cover: { ...cover, alt: cover.alt ?? row.alt } },
      })
    } catch (error) {
      outcomes.set(row.id, { kind: "failed", error: messageOf(error) })
    }
  }
}

/** A site whose posts all look gone at once is failing: those count as failures instead. */
function distrustMassGone(rows: ReadonlyArray<Row>, outcomes: Map<string, Outcome>) {
  for (const source of ["x", "bluesky", "hn"]) {
    const tried = rows.filter((row) => row.source === source && outcomes.has(row.id))
    const gone = tried.filter((row) => outcomes.get(row.id)?.kind === "gone")
    if (gone.length >= MASS_GONE_MIN && gone.length > tried.length * MASS_GONE_SHARE) {
      for (const row of gone) {
        outcomes.set(row.id, {
          kind: "failed",
          error: `${source} answered ${gone.length} of ${tried.length} posts as gone`,
        })
      }
    }
  }
}

const SITES: Record<string, string> = { x: "X", bluesky: "Bluesky", hn: "Hacker News" }

function brokenSites(rows: ReadonlyArray<Row>, outcomes: ReadonlyMap<string, Outcome>) {
  const steps = stepTally()
  for (const { id, source } of rows) {
    const outcome = outcomes.get(id)
    const step = `Loading posts from ${SITES[source] ?? source}`
    if (!outcome) steps.failed(step, "refused with 429")
    else if (outcome.kind === "failed") steps.failed(step, outcome.error)
    else steps.worked(step)
  }
  return steps.broken()
}

/** A refresh can update counts, but cannot qualify a new text-only sample. */
function checkedUpdate(stored: PostContent | null, outcome: Outcome): Outcome {
  if (outcome.kind !== "loaded" || outcome.content.source === "hn") return outcome
  if (leadMedia(outcome.content).length > 0) return outcome
  if (
    !stored ||
    stored.source === "hn" ||
    leadMedia(stored).length > 0 ||
    stored.text !== outcome.content.text
  ) {
    return { kind: "failed", error: "This text-only post has no matching screened sample" }
  }
  return outcome
}

/**
 * Moves kept posts to the id their model has now, as a board can list a model under another id than
 * the one its posts were kept with. Answers how many models moved.
 */
export async function refilePosts(catalog: UsageCatalog) {
  const connection = requireDatabase()
  const { db } = connection
  const known = new Set(catalog.entries.map((entry) => entry.id))
  const match = matcherFor(catalog)
  const kept = await db.selectDistinct({ id: posts.model, name: posts.modelName }).from(posts)
  const [first, ...rest] = kept.flatMap(({ id, name }) => {
    const entry = known.has(id) ? null : match({ id, name })
    // The matcher also pairs a dated build with the undated name, which may be another build.
    if (!entry || splitVersion(entry.name).version !== splitVersion(name).version) return []
    return [
      db.update(posts).set({ model: entry.id, modelName: entry.name }).where(eq(posts.model, id)),
    ]
  })
  if (!first) return 0
  await connection.atomic([first, ...rest, bumpRevision(db, CHANGE_RECORDS.examples)])
  await refreshView(connection)
  return rest.length + 1
}

/** Postgres keeps jsonb keys in its own order, and drops the ones left undefined. */
const sameContent = (loaded: PostContent, stored: PostContent | null) =>
  isDeepStrictEqual(JSON.parse(JSON.stringify(loaded)), stored)

const scoreOf = (content: PostContent) => (content.source === "hn" ? content.points : content.likes)

/**
 * Loads the kept posts again from their sites: new like and point counts, media that moved, posts
 * that went. A failed load keeps the last good copy; only repeated word that a post is gone hides
 * it. The page's examples are rebuilt once, and only when something it shows changed.
 */
export async function refreshPosts(scope: RefreshScope, now = Date.now()): Promise<RefreshReport> {
  const connection = requireDatabase()
  const { db } = connection
  const live = isNull(posts.goneAt)
  const [found, blockRows] = await Promise.all([
    db
      .select({
        id: posts.id,
        url: posts.url,
        source: posts.source,
        authorKey: posts.authorKey,
        authorHandle: posts.authorHandle,
        alt: posts.alt,
        score: posts.score,
        content: posts.content,
        goneSignals: posts.goneSignals,
      })
      .from(posts)
      .where(
        scope === "all"
          ? live
          : and(
              live,
              or(
                gt(posts.postedAt, new Date(now - RECENT_MS).toISOString()),
                gt(posts.goneSignals, 0),
                isNull(posts.content),
              ),
            ),
      ),
    selectBlocks(db),
  ])
  const blocked = blocklist(readBlockRows(blockRows))
  const rows: Array<Row> = found
    .filter((row) => !blocked.hides(row))
    // Posts not loaded yet go first, so a refresh X cuts short still fills them in.
    .toSorted((left, right) => Number(left.content != null) - Number(right.content != null))
    .map(({ authorKey: _key, authorHandle: _handle, content, ...row }) => ({
      ...row,
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only the store writes content
      content: (content ?? null) as PostContent | null,
    }))

  const outcomes = new Map<string, Outcome>()
  await Promise.all([
    loadXPosts(
      rows.filter((row) => row.source === "x"),
      outcomes,
    ),
    loadBluesky(
      rows.filter((row) => row.source === "bluesky"),
      outcomes,
    ),
    loadHnStories(
      rows.filter((row) => row.source === "hn"),
      outcomes,
    ),
  ])
  distrustMassGone(rows, outcomes)

  const at = new Date(now).toISOString()
  const report: RefreshReport = {
    scope,
    checked: outcomes.size,
    updated: 0,
    unchanged: 0,
    failed: 0,
    goneSignals: 0,
    gone: 0,
    skipped: rows.length - outcomes.size,
    errors: [],
    broken: brokenSites(rows, outcomes),
  }
  const writes = []
  const unchanged: Array<string> = []
  for (const row of rows) {
    const result = outcomes.get(row.id)
    if (!result) continue
    const outcome = checkedUpdate(row.content, result)
    if (outcome.kind === "loaded") {
      if (sameContent(outcome.content, row.content) && row.score === scoreOf(outcome.content)) {
        report.unchanged++
        unchanged.push(row.id)
        continue
      }
      report.updated++
      writes.push(
        db
          .update(posts)
          .set({
            content: outcome.content,
            score: scoreOf(outcome.content),
            postedAt: outcome.content.postedAt,
            loadedAt: at,
            checkedAt: at,
            failures: 0,
            goneSignals: 0,
            lastError: null,
          })
          .where(eq(posts.id, row.id)),
      )
    } else if (outcome.kind === "gone" && row.goneSignals + 1 >= GONE_AFTER) {
      report.gone++
      writes.push(
        db
          .update(posts)
          .set({
            content: null,
            goneAt: at,
            checkedAt: at,
            goneSignals: row.goneSignals + 1,
            lastError: outcome.error,
          })
          .where(eq(posts.id, row.id)),
      )
    } else {
      if (outcome.kind === "gone") report.goneSignals++
      else report.failed++
      report.errors.push(`${row.url}: ${outcome.error}`)
      writes.push(
        db
          .update(posts)
          .set({
            checkedAt: at,
            lastError: outcome.error,
            ...(outcome.kind === "gone"
              ? { goneSignals: row.goneSignals + 1 }
              : { failures: sql`${posts.failures} + 1`, goneSignals: 0 }),
          })
          .where(eq(posts.id, row.id)),
      )
    }
  }
  if (unchanged.length > 0) {
    writes.push(
      db
        .update(posts)
        .set({ checkedAt: at, failures: 0, goneSignals: 0, lastError: null })
        .where(inArray(posts.id, unchanged)),
    )
  }

  // Only a new copy or a hidden post changes what the page shows. Every write and the revision go
  // in one transaction, so the revision never misses a change that was saved.
  const changed = report.updated + report.gone > 0
  const [first, ...rest] = writes
  if (first) {
    await connection.atomic([
      first,
      ...rest,
      ...(changed ? [bumpRevision(db, CHANGE_RECORDS.examples)] : []),
    ])
  }
  if (changed) await refreshView(connection)
  return report
}
