import { and, eq, isNotNull, isNull, sql } from "drizzle-orm"

import type { Database } from "../db/client"

import { blocks, posts, revisions } from "../db/schema"
import type { ExampleCategory } from "./examples"
import type { HnPost } from "./hn-posts"
import type { BlockLists, KeptPost } from "./shown"
import type { XPost } from "./x-posts"

export const EXAMPLES_RECORD = "examples"

const CATEGORIES: ReadonlyArray<string> = [
  "coding",
  "agents",
  "reasoning",
  "chat",
  "speed",
  "image",
  "video",
  "text-to-speech",
  "speech-to-speech",
  "speech-to-text",
] satisfies ReadonlyArray<ExampleCategory>
const SOURCES: ReadonlyArray<string> = ["x", "bluesky", "hn"] satisfies ReadonlyArray<
  KeptPost["source"]
>

export type PostContent = XPost | HnPost

/** The database has no revisions yet: it was never migrated, which is never the same as empty. */
export class NotMigratedError extends Error {
  constructor() {
    super("The examples database hasn't been migrated: run scripts/redis-to-neon.ts")
    this.name = "NotMigratedError"
  }
}

const keptColumns = {
  id: posts.id,
  url: posts.url,
  source: posts.source,
  authorKey: posts.authorKey,
  authorHandle: posts.authorHandle,
  model: posts.model,
  modelName: posts.modelName,
  category: posts.category,
  alt: posts.alt,
  pOutput: posts.pOutput,
  score: posts.score,
  foundAt: posts.foundAt,
}

type KeptRow = Omit<KeptPost, "category" | "source"> & { category: string; source: string }

const isCategory = (value: string): value is ExampleCategory => CATEGORIES.includes(value)
const isSource = (value: string): value is KeptPost["source"] => SOURCES.includes(value)

/** A row this build reads, or null for one a newer build filed under a value it doesn't know. */
function kept(row: KeptRow): KeptPost | null {
  const { category, source } = row
  return isCategory(category) && isSource(source) ? { ...row, category, source } : null
}

export function readBlockRows(rows: ReadonlyArray<{ kind: string; key: string }>): BlockLists {
  return {
    posts: rows.flatMap((row) => (row.kind === "post" ? [row.key] : [])),
    authors: rows.flatMap((row) => (row.kind === "author" ? [row.key] : [])),
  }
}

export const selectBlocks = (db: Database) =>
  db.select({ kind: blocks.kind, key: blocks.key }).from(blocks)

/** Every kept post, gone or not, without its content, and the block lists. */
export async function keptPosts(db: Database) {
  const [rows, blockRows] = await Promise.all([
    db
      .select({
        ...keptColumns,
        goneAt: posts.goneAt,
        loaded: sql<boolean>`${posts.content} is not null`,
      })
      .from(posts),
    selectBlocks(db),
  ])

  return {
    posts: rows.flatMap(({ goneAt, loaded, ...row }) => {
      const post = kept(row)
      return post ? [{ ...post, gone: goneAt != null, loaded }] : []
    }),
    blocks: readBlockRows(blockRows),
  }
}

export const selectRevision = (db: Database, record: string) =>
  db
    .select({ revision: revisions.revision })
    .from(revisions)
    .where(eq(revisions.record, record))

/** Counts one more change to `record`. It updates nothing in a database that wasn't migrated. */
export const bumpRevision = (db: Database, record: string) =>
  db
    .update(revisions)
    .set({ revision: sql`${revisions.revision} + 1` })
    .where(eq(revisions.record, record))
    .returning({ revision: revisions.revision })

/** The posts that can be shown: not gone and loaded, with their content. */
export const selectShowable = (db: Database) =>
  db
    .select({ ...keptColumns, content: posts.content })
    .from(posts)
    .where(and(isNull(posts.goneAt), isNotNull(posts.content)))

export const selectUnloaded = (db: Database) =>
  db
    .select({ url: posts.url, lastError: posts.lastError })
    .from(posts)
    .where(and(isNull(posts.goneAt), isNull(posts.content)))

/** Rows read back with their content, which only this module writes. */
export function showable(
  rows: ReadonlyArray<KeptRow & { content: unknown }>,
): Array<KeptPost & { content: PostContent }> {
  return rows.flatMap(({ content, ...row }) => {
    const post = kept(row)
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only this module writes content
    return post && content != null ? [{ ...post, content: content as PostContent }] : []
  })
}
