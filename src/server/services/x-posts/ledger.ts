import { desc, eq, inArray, isNotNull, lt, notInArray, sql } from "drizzle-orm"

import { DAY_MS, FILTERS_VERSION, MAX_RUNS, MAX_SEEN } from "#/packages/contracts"

import { requireDatabase, type Database } from "../db/client"
import { discoveryRuns, seenPosts } from "../db/schema"
import { judge, showsOutputOf, type Drop, type Evidence } from "./judge"
import { knownDate, type Entry } from "./releases"

/** Of the new posts found for a model, how many show its output, and how many posts it got. */
export type Coverage = { model: string; found: number; outputs: number; kept: number }

/** A post discovery looked at, what it ruled, and from what. */
export type Seen = {
  id: string
  ruling: Drop | "kept"
  /** Without answers when something other than `judge` settled it. */
  evidence: Pick<Evidence, "models"> & Partial<Evidence>
}

const judged = <Row extends Seen>(row: Row): row is Row & { evidence: Evidence } =>
  row.evidence.answers != null

/** The posts that need no other look. */
export const selectSeen = (db: Database) =>
  db.select({ id: seenPosts.id }).from(seenPosts).where(eq(seenPosts.filters, FILTERS_VERSION))

/** How many posts need no other look. */
export const countSeen = async (db: Database) =>
  db.$count(seenPosts, eq(seenPosts.filters, FILTERS_VERSION))

const saved = (column: { name: string }) => sql.raw(`excluded.${column.name}`)

/** Saves the posts seen, forgetting those older filters ruled on and the oldest over the limit. */
export function recordSeen(db: Database, seen: ReadonlyArray<Seen>, at: string) {
  const rows = seen.map((row) => ({
    ...row,
    filters: FILTERS_VERSION,
    seenAt: at,
  }))
  const oldest = db
    .select({ id: seenPosts.id })
    .from(seenPosts)
    .orderBy(desc(seenPosts.seenAt))
    .offset(MAX_SEEN)
  return [
    ...(rows.length > 0
      ? [
          db
            .insert(seenPosts)
            .values(rows)
            .onConflictDoUpdate({
              target: seenPosts.id,
              set: {
                filters: FILTERS_VERSION,
                ruling: saved(seenPosts.ruling),
                evidence: saved(seenPosts.evidence),
                seenAt: at,
              },
            }),
        ]
      : []),
    db.delete(seenPosts).where(lt(seenPosts.filters, FILTERS_VERSION)),
    db.delete(seenPosts).where(inArray(seenPosts.id, oldest)),
  ]
}

/** Saves a run, forgetting the oldest over the limit. */
export function recordRun(
  db: Database,
  run: Omit<typeof discoveryRuns.$inferInsert, "trending"> & {
    trending: ReadonlyArray<Coverage & { released: string | null }>
  },
) {
  const latest = db
    .select({ id: discoveryRuns.id })
    .from(discoveryRuns)
    .orderBy(desc(discoveryRuns.id))
    .limit(MAX_RUNS)
  return [
    db.insert(discoveryRuns).values(run),
    db.delete(discoveryRuns).where(notInArray(discoveryRuns.id, latest)),
  ] as const
}

/** How a release's posts fare under today's rules. */
export type Replayed = {
  model: string
  released: string | null
  /** From its release to the first post kept. */
  daysToFirst: number | null
  /** How many of the runs still kept searched for it. */
  searched: number
  found: number
  outputs: number
  kept: number
  /** How many were kept when they were found. */
  keptThen: number
  dropped: Partial<Record<Drop, number>>
}

/**
 * Judges every saved post again by today's rules, without Jev and without saving anything, and
 * answers what became of each release's posts, newest first. A post counts for the release it was
 * found for, unless today's rules file it under another it names.
 */
export async function replayLedger(): Promise<Array<Replayed>> {
  const { db } = requireDatabase()
  const [rows, runs] = await Promise.all([
    db.select().from(seenPosts).where(isNotNull(seenPosts.evidence)),
    db.select({ trending: discoveryRuns.trending }).from(discoveryRuns),
  ])
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only `recordSeen` writes these
  const seen = rows as Array<Seen & { seenAt: string }>

  const releases = new Map<string, Replayed>()
  const of = (model: string, released: string | null) => {
    const held = releases.get(model) ?? {
      model,
      released,
      daysToFirst: null,
      searched: 0,
      found: 0,
      outputs: 0,
      kept: 0,
      keptThen: 0,
      dropped: {},
    }
    held.released ??= released
    releases.set(model, held)
    return held
  }
  for (const { trending } of runs) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only `recordRun` writes these
    const covered = (trending ?? []) as NonNullable<Parameters<typeof recordRun>[1]["trending"]>
    for (const { model, released } of covered) of(model, released).searched++
  }

  const ofEntry = (entry: Entry) => of(entry.name, knownDate(entry) || null)
  for (const row of seen) {
    const [found] = row.evidence.models
    const release = ofEntry(found)
    release.found++
    if (judged(row) && showsOutputOf(found, row.evidence.answers)) release.outputs++
    // What a user submitted for another model or category stays turned down, whatever Jev said.
    const ruling = judged(row) && row.ruling !== "not as submitted" ? judge(row.evidence) : null
    const drop = ruling ? ("drop" in ruling ? ruling.drop : null) : row.ruling
    if (row.ruling === "kept") release.keptThen++
    if (drop && drop !== "kept") {
      release.dropped[drop] = (release.dropped[drop] ?? 0) + 1
      continue
    }
    const credited = ruling && !("drop" in ruling) ? ofEntry(ruling.model) : release
    credited.kept++
    if (!credited.released) continue
    const days = Math.floor((Date.parse(row.seenAt) - Date.parse(credited.released)) / DAY_MS)
    credited.daysToFirst = Math.min(credited.daysToFirst ?? days, days)
  }
  return [...releases.values()].toSorted(
    (left, right) =>
      (right.released ?? "").localeCompare(left.released ?? "") || right.found - left.found,
  )
}
