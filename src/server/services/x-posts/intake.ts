import { desc, eq, inArray, ne, notInArray } from "drizzle-orm"

import {
  CHANGE_RECORDS,
  FILTERS_VERSION,
  MAX_RUNS,
  MAX_SEEN,
  MIN_P_CREDITED,
  SCREENS_AT_ONCE,
  STARVED_OUTPUTS,
} from "#/packages/contracts"

import { bumpRevision } from "../db/revisions"
import { discoveryRuns, posts, seenPosts } from "../db/schema"
import type { ExampleCategory } from "./examples"
import { judge, showsOutput, unfit, type Drop } from "./judge"
import { PostGoneError } from "./post"
import type { Entry, Release, Releases } from "./releases"
import { requireJev, screen } from "./screening"
import { blocklist, type KeptPost } from "./shown"
import type { Candidate, Lead } from "./site"
import { SITES } from "./sites"
import { limited, messageOf, stepTally } from "./steps"
import { readBlockRows, requireCopied, selectBlocks } from "./store"
import { refreshView } from "./view"

/** What a post's site counts it by: likes on X and Bluesky, points on Hacker News. */
type Standing = { likes: number } | { source: "hn"; author: string; points: number }

export type DiscoveredPost = Pick<
  KeptPost,
  "url" | "alt" | "model" | "modelName" | "category" | "pOutput" | "foundAt"
> &
  Standing

export type DiscoveryReport = {
  searches: number
  candidates: number
  screened: number
  accepted: Array<DiscoveredPost>
  errors: Array<string>
  /** Each site or service that failed every time, and each model whose every output was dropped. */
  broken: Array<string>
  /** The models a search run looked for, most mentioned first, and what became of their posts. */
  trending: Array<Coverage>
}

/** Of the new posts found for a model, how many show its output, and how many posts it got. */
export type Coverage = { model: string; found: number; outputs: number; kept: number }

/** A kept post as reports and the MCP give it. */
export function reported(
  post: Pick<KeptPost, keyof DiscoveredPost | "source" | "score">,
  author: string,
): DiscoveredPost {
  const { url, alt, model, modelName, category, pOutput, foundAt, source, score } = post
  const standing: Standing = source === "hn" ? { source, author, points: score } : { likes: score }
  return { url, alt, model, modelName, category, pOutput, foundAt, ...standing }
}

/** Where a post is filed, and as what. */
type Filing = Pick<KeptPost, "alt" | "model" | "modelName" | "category" | "pOutput" | "foundAt">

/** The kept post's row, with the page's copy of it. */
async function rowOf(post: Candidate, filing: Filing) {
  const { id, source, url, authorKey, authorHandle, score, postedAt } = post
  const content = await post.copy(filing.alt).catch(() => null)
  return {
    id,
    source,
    url,
    authorKey,
    authorHandle,
    score,
    postedAt,
    ...filing,
    content,
    loadedAt: content ? filing.foundAt : null,
    checkedAt: filing.foundAt,
  }
}

/**
 * Takes the posts a run finds: loads, filters and screens each one not seen before, then saves the
 * sure outputs. Media posts a user `picked` for a category are kept without asking Jev or counting
 * likes, including ones Jev turned down before.
 */
export async function openIntake(
  source: "search" | "submitted",
  releases: Releases,
  now: number,
  picked?: ExampleCategory,
) {
  if (!picked) requireJev()

  const at = new Date(now).toISOString()
  const connection = await requireCopied()
  const { db } = connection
  const [kept, seen, blockRows] = await Promise.all([
    db.select({ id: posts.id, model: posts.model }).from(posts),
    // Posts turned down under older filters get another look.
    picked
      ? []
      : db
          .select({ id: seenPosts.id })
          .from(seenPosts)
          .where(eq(seenPosts.filters, FILTERS_VERSION)),
    selectBlocks(db),
  ])
  const blocked = blocklist(readBlockRows(blockRows))
  const known = new Set([...[...seen, ...kept].map(({ id }) => id), ...blocked.posts])
  const rulings = new Map<string, Drop | "kept">()
  const accepted: Array<{ post: Candidate; filing: Filing }> = []
  const pool = limited(SCREENS_AT_ONCE)
  const steps = stepTally()
  const report: DiscoveryReport = {
    searches: 0,
    candidates: 0,
    screened: 0,
    accepted: [],
    errors: [],
    broken: [],
    trending: [],
  }
  const coverage = new Map<string, Coverage>()
  const coverageOf = (model: Entry) => {
    const held = coverage.get(model.id) ?? { model: model.name, found: 0, outputs: 0, kept: 0 }
    coverage.set(model.id, held)
    return held
  }

  function accept(post: Candidate, model: Entry, category: ExampleCategory, pOutput: number) {
    const filing = {
      alt: post.alt ?? `Output from ${model.name}`,
      model: model.id,
      modelName: model.name,
      category,
      pOutput,
      foundAt: at,
    }
    accepted.push({ post, filing })
    report.accepted.push(reported({ ...post, ...filing }, post.author))
    return "kept" as const
  }

  /** What becomes of a post found for `model`, or null to look at it again another day. */
  async function consider(lead: Lead, model: Entry): Promise<Drop | "kept" | null> {
    const loading = `Loading posts from ${SITES[lead.source].name}`
    const post = await lead.load().catch((error: unknown) => {
      report.errors.push(`${lead.url}: ${messageOf(error)}`)
      if (error instanceof PostGoneError) steps.worked(loading)
      else steps.failed(loading, error)
      return error instanceof PostGoneError ? "gone" : null
    })
    if (post == null || post === "gone") return post
    steps.worked(loading)

    const models = [model, ...releases.rivals(post.text, model)]
    const drop = unfit(post, models, blocked, picked != null)
    // A growing post of words alone gets another chance on the next search.
    if (drop) return drop === "few likes" && post.words != null ? null : drop

    report.screened++
    if (picked && post.words == null) return accept(post, model, picked, 1)
    try {
      const answers = await screen(post, models)
      steps.worked("Screening")
      if (showsOutput(answers) && (answers.credited[model.id] ?? 0) >= MIN_P_CREDITED)
        coverageOf(model).outputs++
      const { postedAt, plays } = post
      const ruling = judge({ models, postedAt, plays, answers })
      if ("drop" in ruling) return ruling.drop
      if (picked && (ruling.category !== picked || ruling.model !== model))
        return "not as submitted"
      coverageOf(ruling.model).kept++
      return accept(post, ruling.model, ruling.category, answers.pOutput)
    } catch (error) {
      steps.failed("Screening", error)
      report.errors.push(`${lead.url}: ${messageOf(error)}`)
      return null
    }
  }

  return {
    report,
    steps,
    /** How many posts are kept for a release already. */
    keptFor: ({ model }: Release) => kept.filter((post) => post.model === model.id).length,
    /** Queues the posts not seen before, found for `model`. */
    offer(leads: ReadonlyArray<Lead>, model: Entry) {
      for (const lead of leads) {
        if (known.has(lead.id)) continue
        known.add(lead.id)
        report.candidates++
        coverageOf(model).found++
        pool.run(async () => {
          const ruling = await consider(lead, model)
          if (ruling) rulings.set(lead.id, ruling)
        })
      }
    },
    /**
     * Saves the accepted posts with their content, the posts seen, and the run, in one step. A
     * search run says which releases it `searched` for, a submitted one for which `model`.
     */
    async finish({ model, searched = [] }: { model?: string; searched?: ReadonlyArray<Release> }) {
      await pool.done()
      report.trending = searched.map((release) => coverageOf(release.model))
      report.broken = [
        ...steps.broken(),
        ...report.trending.flatMap(({ model: name, outputs, kept: got }) =>
          got === 0 && outputs >= STARVED_OUTPUTS
            ? [`${name} got no example from ${outputs} posts showing its output`]
            : [],
        ),
      ]
      const rows = await Promise.all(accepted.map(({ post, filing }) => rowOf(post, filing)))
      await connection.atomic([
        db.insert(discoveryRuns).values({
          at,
          source,
          model: model ?? null,
          searches: report.searches,
          candidates: report.candidates,
          screened: report.screened,
          accepted: report.accepted.length,
          errors: report.errors.length,
        }),
        ...(rows.length > 0 ? [db.insert(posts).values(rows).onConflictDoNothing()] : []),
        ...(rulings.size > 0
          ? [
              db
                .insert(seenPosts)
                .values(
                  [...rulings.keys()].map((id) => ({ id, filters: FILTERS_VERSION, seenAt: at })),
                )
                .onConflictDoUpdate({
                  target: seenPosts.id,
                  set: { filters: FILTERS_VERSION, seenAt: at },
                }),
            ]
          : []),
        db.delete(seenPosts).where(ne(seenPosts.filters, FILTERS_VERSION)),
        db
          .delete(seenPosts)
          .where(
            inArray(
              seenPosts.id,
              db
                .select({ id: seenPosts.id })
                .from(seenPosts)
                .orderBy(desc(seenPosts.seenAt))
                .offset(MAX_SEEN),
            ),
          ),
        db
          .delete(discoveryRuns)
          .where(
            notInArray(
              discoveryRuns.id,
              db
                .select({ id: discoveryRuns.id })
                .from(discoveryRuns)
                .orderBy(desc(discoveryRuns.id))
                .limit(MAX_RUNS),
            ),
          ),
        ...(rows.length > 0 ? [bumpRevision(db, CHANGE_RECORDS.examples)] : []),
      ])
      if (rows.length > 0) await refreshView(connection)
      return report
    },
  }
}
