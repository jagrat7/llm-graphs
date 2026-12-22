import { and, desc, eq, inArray, isNotNull, ne, notInArray, sql } from "drizzle-orm"

import { DAY_MS, MAX_RUNS, MAX_SEEN, QUESTIONS_VERSION, RULES_VERSION } from "#/packages/contracts"

import { requireDatabase, type Database } from "../db/client"
import { discoveryRuns, posts, seenPosts } from "../db/schema"
import { judge, showsOutputOf, type Drop, type Evidence } from "./judge"
import { knownDate, type Entry } from "./releases"

/** Of the new posts found for a model, how many show its output, and how many posts it got. */
export type Coverage = { model: string; found: number; outputs: number; kept: number }

/** A post discovery looked at, what it ruled, and from what. */
export type Seen = {
  id: string
  url: string
  ruling: Drop | "kept"
  /** Without answers when something other than `judge` settled it. */
  evidence: Pick<Evidence, "models"> & Partial<Evidence>
}

const judged = <Row extends Seen>(row: Row): row is Row & { evidence: Evidence } =>
  row.evidence.answers != null

/** The posts that need no other look. */
export const selectSeen = (db: Database) =>
  db
    .select({ id: seenPosts.id })
    .from(seenPosts)
    .where(and(eq(seenPosts.questions, QUESTIONS_VERSION), eq(seenPosts.rules, RULES_VERSION)))

async function selectLedger(db: Database, only = sql`true`) {
  const { id, url, ruling, evidence, seenAt } = seenPosts
  const rows = await db
    .select({ id, url, ruling, evidence, seenAt })
    .from(seenPosts)
    .where(and(eq(seenPosts.questions, QUESTIONS_VERSION), isNotNull(evidence), only))
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only `recordSeen` writes these
  return rows as Array<Seen & { seenAt: string }>
}

/** The posts whose saved answers were judged by other rules than today's. */
export const selectStale = async (db: Database) =>
  (await selectLedger(db, ne(seenPosts.rules, RULES_VERSION))).filter(judged)

const saved = (column: { name: string }) => sql.raw(`excluded.${column.name}`)

/** Saves the posts seen, forgetting those asked other questions and the oldest over the limit. */
export function recordSeen(db: Database, seen: ReadonlyArray<Seen>, at: string) {
  const rows = seen.map((row) => ({
    ...row,
    questions: QUESTIONS_VERSION,
    rules: RULES_VERSION,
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
                questions: QUESTIONS_VERSION,
                rules: RULES_VERSION,
                url: saved(seenPosts.url),
                ruling: saved(seenPosts.ruling),
                evidence: saved(seenPosts.evidence),
                seenAt: at,
              },
            }),
        ]
      : []),
    db.delete(seenPosts).where(ne(seenPosts.questions, QUESTIONS_VERSION)),
    db.delete(seenPosts).where(inArray(seenPosts.id, oldest)),
  ]
}

/** Marks posts as judged by today's rules, from the answers they already have. */
export function recordRejudged(db: Database, seen: ReadonlyArray<Pick<Seen, "id" | "ruling">>) {
  return [...new Set(seen.map(({ ruling }) => ruling))].map((ruling) => {
    const ids = seen.flatMap((row) => (row.ruling === ruling ? [row.id] : []))
    return db
      .update(seenPosts)
      .set({ rules: RULES_VERSION, ruling })
      .where(inArray(seenPosts.id, ids))
  })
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
  /** From its release to its first kept post. */
  daysToFirst: number | null
  /** How many of the runs still kept searched for it. */
  searched: number
  found: number
  outputs: number
  kept: number
  /** How many the rules they were judged by kept. */
  keptThen: number
  dropped: Partial<Record<Drop, number>>
}

/**
 * Judges every saved post again by today's rules, without Jev and without saving anything, and
 * answers what became of each release's posts, newest first.
 */
export async function replayLedger(): Promise<Array<Replayed>> {
  const { db } = requireDatabase()
  const [seen, kept, runs] = await Promise.all([
    selectLedger(db),
    db.select({ id: posts.id, model: posts.modelName, at: posts.foundAt }).from(posts),
    db.select({ trending: discoveryRuns.trending }).from(discoveryRuns),
  ])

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
  const keptAt = new Map(kept.map((post) => [post.id, post]))
  for (const row of seen) {
    const [found] = row.evidence.models
    const release = ofEntry(found)
    release.found++
    if (judged(row) && showsOutputOf(found, row.evidence.answers)) release.outputs++
    // What a user submitted for another model or category stays turned down, whatever Jev said.
    const ruling = judged(row) && row.ruling !== "not as submitted" ? judge(row.evidence) : null
    const drop = ruling ? ("drop" in ruling ? ruling.drop : null) : row.ruling
    const model = ruling && !("drop" in ruling) ? ruling.model : found
    if (row.ruling === "kept") of(keptAt.get(row.id)?.model ?? found.name, null).keptThen++
    if (drop && drop !== "kept") {
      release.dropped[drop] = (release.dropped[drop] ?? 0) + 1
      keptAt.delete(row.id)
      continue
    }
    ofEntry(model).kept++
    if (!keptAt.has(row.id)) keptAt.set(row.id, { id: row.id, model: model.name, at: row.seenAt })
  }

  for (const { model, at } of keptAt.values()) {
    const release = releases.get(model)
    if (!release?.released) continue
    const days = Math.floor((Date.parse(at) - Date.parse(release.released)) / DAY_MS)
    release.daysToFirst = Math.min(release.daysToFirst ?? days, days)
  }
  return [...releases.values()].toSorted(
    (left, right) =>
      (right.released ?? "").localeCompare(left.released ?? "") || right.found - left.found,
  )
}
