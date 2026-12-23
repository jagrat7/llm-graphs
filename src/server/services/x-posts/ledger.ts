import { desc, eq, inArray, isNotNull, lt, notInArray, sql } from "drizzle-orm"

import { DAY_MS, FILTERS_VERSION, MAX_RUNS, MAX_SEEN } from "#/packages/contracts"

import { requireDatabase, type Database } from "../db/client"
import { discoveryRuns, seenPosts } from "../db/schema"
import { judge, showsOutputOf, type Drop, type Evidence } from "./judge"
import { knownDate, type Entry } from "./releases"

type Dates = Pick<Entry, "releaseDate" | "listedAt">

/** Of the new posts found for a model, how many show its output, and how many posts it got. */
export type Coverage = { model: string; found: number; outputs: number; kept: number }

/** A post discovery looked at, what it ruled, and from what. */
export type Seen = {
  id: string
  ruling: Drop | "kept"
  /** Without answers when something other than `judge` settled it. A kept post was `filed` under. */
  evidence: Pick<Evidence, "models"> & Partial<Evidence> & { filed?: Entry }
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
    trending: ReadonlyArray<Coverage & Dates>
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

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only `recordRun` writes these
const coveredBy = (trending: unknown) => (trending ?? []) as ReadonlyArray<Coverage & Dates>

/** When each model was last searched for, by name, in the runs still kept. */
export async function lastSearched(db: Database): Promise<ReadonlyMap<string, string>> {
  const runs = await db
    .select({ at: discoveryRuns.at, trending: discoveryRuns.trending })
    .from(discoveryRuns)
    .orderBy(discoveryRuns.id)
  return new Map(
    runs.flatMap(({ at, trending }) =>
      coveredBy(trending).map(({ model }) => [model, at] as const),
    ),
  )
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

  const releases = new Map<string, Replayed & Dates & { firstKept?: string }>()
  const of = (model: string, { releaseDate, listedAt }: Dates) => {
    const held = releases.get(model) ?? {
      model,
      releaseDate,
      listedAt,
      released: null,
      daysToFirst: null,
      searched: 0,
      found: 0,
      outputs: 0,
      kept: 0,
      keptThen: 0,
      dropped: {},
    }
    // A board can date a model after OpenRouter listed it.
    held.releaseDate ??= releaseDate
    held.listedAt ??= listedAt
    releases.set(model, held)
    return held
  }
  for (const { trending } of runs) {
    for (const { model, ...dates } of coveredBy(trending)) of(model, dates).searched++
  }

  const ofEntry = (entry: Entry) => of(entry.name, entry)
  for (const row of seen) {
    const { models, filed = models[0] } = row.evidence
    const release = ofEntry(models[0])
    release.found++
    if (judged(row) && showsOutputOf(models[0], row.evidence.answers)) release.outputs++
    if (row.ruling === "kept") ofEntry(filed).keptThen++
    const ruling = judged(row)
      ? judge(row.evidence)
      : row.ruling === "kept"
        ? { model: filed }
        : { drop: row.ruling }
    if ("drop" in ruling) {
      release.dropped[ruling.drop] = (release.dropped[ruling.drop] ?? 0) + 1
      continue
    }
    const credited = ofEntry(ruling.model)
    credited.kept++
    if (row.seenAt < (credited.firstKept ?? "~")) credited.firstKept = row.seenAt
  }

  return [...releases.values()]
    .map(({ releaseDate, listedAt, firstKept, ...counts }) => {
      const released = knownDate({ releaseDate, listedAt }) || null
      const days =
        released && firstKept
          ? Math.floor((Date.parse(firstKept) - Date.parse(released)) / DAY_MS)
          : null
      return { ...counts, released, daysToFirst: days }
    })
    .toSorted(
      (left, right) =>
        (right.released ?? "").localeCompare(left.released ?? "") || right.found - left.found,
    )
}
