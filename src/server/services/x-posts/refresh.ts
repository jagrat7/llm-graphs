import { isDeepStrictEqual } from "node:util"

import { and, eq, gt, inArray, isNull, or, sql } from "drizzle-orm"

import {
  CHANGE_RECORDS,
  GONE_AFTER,
  MASS_GONE_MIN,
  MASS_GONE_SHARE,
  RECENT_MS,
} from "#/packages/contracts"

import { requireDatabase } from "../db/client"
import { bumpRevision } from "../db/revisions"
import { posts } from "../db/schema"
import { scoreOf, wordsOnly, type PostContent } from "./post"
import { blocklist } from "./shown"
import type { Outcome, Stored } from "./site"
import { isSource, SITES } from "./sites"
import { stepTally } from "./steps"
import { readBlockRows, selectBlocks } from "./store"
import { refreshView } from "./view"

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

type Row = Stored & { source: string; score: number; goneSignals: number }
type Outcomes = Map<string, Outcome>

/** A site whose posts all look gone at once is failing: those count as failures instead. */
function distrustMassGone(rows: ReadonlyArray<Row>, outcomes: Outcomes) {
  for (const source of Object.keys(SITES)) {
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

function brokenSites(rows: ReadonlyArray<Row>, outcomes: Outcomes) {
  const steps = stepTally()
  for (const { id, source } of rows) {
    const outcome = outcomes.get(id)
    const step = `Loading posts from ${isSource(source) ? SITES[source].name : source}`
    if (!outcome) steps.failed(step, "refused with 429")
    else if (outcome.kind === "failed") steps.failed(step, outcome.error)
    else steps.worked(step)
  }
  return steps.broken()
}

/** A refresh can update counts, but cannot qualify a new text-only sample. */
function checkedUpdate(stored: PostContent | null, outcome: Outcome): Outcome {
  if (outcome.kind !== "loaded") return outcome
  const words = wordsOnly(outcome.content)
  if (words == null || (stored && words === wordsOnly(stored))) return outcome
  return { kind: "failed", error: "This text-only post has no matching screened sample" }
}

/** Postgres keeps jsonb keys in its own order, and drops the ones left undefined. */
const sameContent = (loaded: PostContent, stored: PostContent | null) =>
  isDeepStrictEqual(JSON.parse(JSON.stringify(loaded)), stored)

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

  const reloaded = await Promise.all(
    Object.entries(SITES).map(([source, site]) =>
      site.reload(rows.filter((row) => row.source === source)),
    ),
  )
  const outcomes: Outcomes = new Map(reloaded.flatMap((loaded) => [...loaded]))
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
