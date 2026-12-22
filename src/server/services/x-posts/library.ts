import { count, desc, eq, sql } from "drizzle-orm"

import {
  CHANGE_RECORDS,
  FILTERS_VERSION,
  KEEP_PER_AUTHOR,
  KEEP_PER_MODEL,
  MIN_LIKES,
  MIN_POINTS,
  MIN_TEXT_LIKES,
} from "#/packages/contracts"

import { database, requireDatabase } from "../db/client"
import { bumpRevision } from "../db/revisions"
import { blocks, discoveryRuns, posts, seenPosts } from "../db/schema"
import { resolveBlueskyHandle } from "./bluesky"
import type { ExampleCategory } from "./examples"
import { openIntake, reported } from "./intake"
import type { Releases } from "./releases"
import { blocklist, shownPosts } from "./shown"
import type { Lead } from "./site"
import { leadTo } from "./sites"
import { keptPosts, requireCopied } from "./store"
import { refreshView } from "./view"

/** Who found the links: the user, who already checked them, or an agent, whose finds Jev screens. */
export type SubmittedBy = "user" | "agent"

export type SubmitOptions = {
  /** Required. `user` keeps the links as they are; `agent` has Jev judge them like a search. */
  from?: SubmittedBy
  /** Older name for `from`: `true` is `agent`, `false` is `user`. */
  screen?: boolean
  /** Where a user's post files when the model makes no media. */
  category?: ExampleCategory
}

/**
 * Who found the links, from `from` or the older `screen`. Throws when neither says, so an agent's
 * own finds never skip Jev by leaving it out.
 */
export function submittedBy({ from, screen }: Pick<SubmitOptions, "from" | "screen">): SubmittedBy {
  const legacy = screen == null ? undefined : screen ? "agent" : "user"
  if (from != null && legacy != null && from !== legacy) {
    throw new Error(`from "${from}" and screen ${screen} disagree; give only from`)
  }
  const by = from ?? legacy
  if (by == null) {
    throw new Error(
      'Say who found the links: from "user" for links the user sent, or from "agent" for posts you found, which Jev screens',
    )
  }
  return by
}

/**
 * Keeps posts for `modelId`. A user's media posts skip Jev and the like minimum; an agent's are
 * judged like a search would judge them. Text-only posts always require screening.
 */
export async function submit(
  links: ReadonlyArray<string>,
  modelId: string,
  releases: Releases,
  options: SubmitOptions,
  now = Date.now(),
) {
  const screen = submittedBy(options) === "agent"
  const model = releases.entry(modelId)
  if (!model) throw new Error(`Unknown model "${modelId}"; list_models gives the ids`)
  const filed = model.makes ?? options.category
  if (!screen && !filed) throw new Error(`Give a category for "${modelId}", which makes no media`)
  const leads = links.flatMap((link) => leadTo(link) ?? [])
  // A Bluesky post linked by handle and by DID is one post, so it's screened and counted once,
  // by its DID link: a DID names the account for good, a handle may be one it no longer uses.
  const byPost = new Map<string, Lead>()
  for (const lead of leads) {
    const held = byPost.get(lead.id)
    if (!held?.url.includes("/profile/did:")) byPost.set(lead.id, lead)
  }

  const intake = await openIntake("submitted", releases, now, screen ? undefined : filed)
  intake.offer([...byPost.values()], model)
  const report = await intake.finish({ model: model.id })
  return {
    ...report,
    invalid: links.length - leads.length,
    alreadySeen: byPost.size - report.candidates,
  }
}

export type BlockTarget = { post?: string; author?: string }

/** Hides a post or every post by an author, or shows them again with `blocked` false. */
export async function setBlocked(target: BlockTarget, blocked: boolean) {
  const post = target.post == null ? null : (leadTo(target.post)?.id ?? null)
  if (target.post != null && post == null) throw new Error(`Not a post id or link: ${target.post}`)
  const author = target.author?.trim().replace(/^@/, "").toLowerCase() || null
  if (!post && !author) throw new Error("Give a post or an author")
  // Kept Bluesky posts link by DID, so blocking a Bluesky handle blocks its DID too.
  const did = author?.includes(".") ? await resolveBlueskyHandle(author) : null

  const keys = [
    ...(post ? [{ kind: "post", key: post }] : []),
    ...[author, did].flatMap((key) => (key ? [{ kind: "author", key: key.toLowerCase() }] : [])),
  ]
  const connection = await requireCopied()
  const { db } = connection
  await connection.atomic([
    blocked
      ? db.insert(blocks).values(keys).onConflictDoNothing()
      : db.delete(blocks).where(
          sql`(${blocks.kind}, ${blocks.key}) in (${sql.join(
            keys.map(({ kind, key }) => sql`(${kind}, ${key})`),
            sql`, `,
          )})`,
        ),
    bumpRevision(db, CHANGE_RECORDS.examples),
  ])
  await refreshView(connection)
  return { post, author, blocked }
}

/**
 * Moves kept posts to the id their model has now, as a board can list a model under another id than
 * the one its posts were kept with. Answers how many models moved.
 */
export async function refilePosts(releases: Releases) {
  const connection = requireDatabase()
  const { db } = connection
  const kept = await db.selectDistinct({ id: posts.model, name: posts.modelName }).from(posts)
  const [first, ...rest] = kept.flatMap((filed) => {
    const now = releases.movedTo(filed)
    return now
      ? [
          db
            .update(posts)
            .set({ model: now.id, modelName: now.name })
            .where(eq(posts.model, filed.id)),
        ]
      : []
  })
  if (!first) return 0
  await connection.atomic([first, ...rest, bumpRevision(db, CHANGE_RECORDS.examples)])
  await refreshView(connection)
  return rest.length + 1
}

/** What a server without a database reads, as a server without Redis read an empty store. */
const NOTHING_KEPT = { posts: [], blocks: { posts: [], authors: [] } }

export type PostFilter = { model?: string; category?: ExampleCategory; limit?: number }

/** The posts the page can show: not gone, and loaded. */
const showable = <Post extends { gone: boolean; loaded: boolean }>(kept: ReadonlyArray<Post>) =>
  kept.filter((post) => !post.gone && post.loaded)

/** Kept posts, most liked first, each marked with whether the page shows it. */
export async function listPosts({ model, category, limit = 50 }: PostFilter) {
  const connection = database()
  const kept = connection ? await keptPosts(connection.db) : NOTHING_KEPT
  const shown = new Set(shownPosts(showable(kept.posts), kept.blocks).map((post) => post.id))
  const blocked = blocklist(kept.blocks)
  const matching = kept.posts
    .filter(
      (post) =>
        (model == null || post.model === model) && (category == null || post.category === category),
    )
    .toSorted((left, right) => right.score - left.score)
  return {
    total: matching.length,
    posts: matching.slice(0, limit).map((post) => ({
      ...reported(post, post.authorKey.replace(/^hn:/, "")),
      shown: shown.has(post.id),
      blocked: blocked.hides(post),
      gone: post.gone,
      loaded: post.loaded,
    })),
  }
}

/** Posts kept and shown per model, the block lists, and the latest runs. */
export async function discoveryStats() {
  const db = database()?.db
  const [kept, [seen], runs] = db
    ? await Promise.all([
        keptPosts(db),
        db.select({ count: count() }).from(seenPosts).where(eq(seenPosts.filters, FILTERS_VERSION)),
        db.select().from(discoveryRuns).orderBy(desc(discoveryRuns.id)).limit(10),
      ])
    : [NOTHING_KEPT, [], []]
  const live = kept.posts.filter((post) => !post.gone)
  const shown = shownPosts(showable(kept.posts), kept.blocks)
  const perModel = new Map<
    string,
    { model: string; modelName: string; kept: number; shown: number }
  >()
  for (const post of live) {
    const entry = perModel.get(post.model) ?? {
      model: post.model,
      modelName: post.modelName,
      kept: 0,
      shown: 0,
    }
    entry.kept++
    perModel.set(post.model, entry)
  }
  for (const post of shown) {
    const entry = perModel.get(post.model)
    if (entry) entry.shown++
  }
  return {
    kept: live.length,
    shown: shown.length,
    gone: kept.posts.length - live.length,
    notLoaded: live.filter((post) => !post.loaded).length,
    seen: seen?.count ?? 0,
    limits: {
      perModelAndCategory: KEEP_PER_MODEL,
      perAuthor: KEEP_PER_AUTHOR,
      minLikes: MIN_LIKES,
      minTextLikes: MIN_TEXT_LIKES,
      minPoints: MIN_POINTS,
    },
    models: [...perModel.values()].toSorted((left, right) => right.kept - left.kept),
    blockedPosts: kept.blocks.posts,
    blockedAuthors: kept.blocks.authors,
    runs: runs.map(({ id: _id, model, ...run }) => ({ ...run, ...(model ? { model } : {}) })),
  }
}
