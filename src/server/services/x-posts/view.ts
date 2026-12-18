import { gunzipSync, gzipSync } from "node:zlib"

import { z } from "zod"

import { CHANGE_RECORDS, EXAMPLES_VIEW_KEY, EXAMPLES_VIEW_RETRY_MS } from "#/packages/contracts"

import { runInBackground } from "../background"
import { sharedSourceCache, StoreUnreachableError } from "../cache/cache"
import { database, type Connection } from "../db/client"
import { selectRevision } from "../db/revisions"
import { shownPosts, type BlockLists, type KeptPost } from "./shown"
import {
  NotMigratedError,
  readBlockRows,
  selectBlocks,
  selectShowable,
  readUnlistedRows,
  selectUnlisted,
  selectUnloaded,
  showable,
  type PostContent,
} from "./store"
import type { UnlistedModel, XPostsPayload } from "./x-posts"

type View = { revision: number; payload: XPostsPayload }

const copySchema = z.object({ revision: z.number(), gzip: z.string() })

let current: View | undefined
let loading: Promise<View | null> | undefined
let catchingUp: Promise<void> | undefined
let retryAt = 0
/**
 * Redis had no shared copy when last asked, with nothing else to read: the change marker then,
 * and until when to leave it. A copy lands with a new marker, so the next look waits for one.
 */
let missing: { marker: string | null; until: number } | undefined
/** Whether this process has compared its view with Neon's revision since it started. */
let verified = false
let verifying: Promise<void> | undefined
/** One upload of the shared copy at a time, and none for a while after one fails. */
let publishing: Promise<void> | undefined
let publishRetryAt = 0

/** The page's examples from the kept posts: most liked first, capped, blocked ones left out. */
export function buildPayload(
  posts: ReadonlyArray<KeptPost & { content: PostContent }>,
  blocks: BlockLists,
  unloaded: ReadonlyArray<{ url: string; lastError: string | null }> = [],
  unlisted: ReadonlyArray<UnlistedModel> = [],
): XPostsPayload {
  const shown = shownPosts(posts, blocks)
  const groups = new Map<string, XPostsPayload["groups"][number] & { posts: Array<string> }>()
  for (const post of shown) {
    const key = `${post.category}:${post.model}`
    const group = groups.get(key) ?? {
      label: post.modelName,
      category: post.category,
      models: [post.model],
      posts: [],
    }
    group.posts.push(post.content.id)
    groups.set(key, group)
  }

  return {
    groups: [...groups.values()],
    posts: shown.map((post) => post.content),
    dropped: unloaded.flatMap(({ url, lastError }) =>
      lastError == null ? [] : [{ url, reason: lastError }],
    ),
    unlisted: [...unlisted],
  }
}

/** Reads the view in one transaction, revision first, so its label is never newer than its rows. */
async function readFromDatabase(connection: Connection): Promise<View> {
  const { db } = connection
  const [[found], rows, blockRows, unloaded, unlisted] = await connection.atomic([
    selectRevision(db, CHANGE_RECORDS.examples),
    selectShowable(db),
    selectBlocks(db),
    selectUnloaded(db),
    selectUnlisted(db),
  ])
  if (!found) throw new NotMigratedError()

  return {
    revision: found.revision,
    payload: buildPayload(
      showable(rows),
      readBlockRows(blockRows),
      unloaded,
      readUnlistedRows(unlisted),
    ),
  }
}

function encode(view: View) {
  return {
    revision: view.revision,
    gzip: gzipSync(JSON.stringify(view.payload)).toString("base64"),
  }
}

function decode(raw: unknown): View | null {
  const copy = copySchema.safeParse(raw)
  if (!copy.success) return null
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only `publish` writes the copy
  const payload = JSON.parse(
    gunzipSync(Buffer.from(copy.data.gzip, "base64")).toString("utf8"),
  ) as XPostsPayload
  return { revision: copy.data.revision, payload }
}

/** Keeps `view` unless this process already holds a later revision. */
function adopt(view: View) {
  if (!current || view.revision > current.revision) current = view
  return current
}

async function publish(view: View) {
  try {
    await sharedSourceCache().publish(
      EXAMPLES_VIEW_KEY,
      encode(view),
      CHANGE_RECORDS.examples,
      view.revision,
    )
  } catch (error) {
    if (!(error instanceof StoreUnreachableError)) throw error
    console.warn("[examples] the shared copy wasn't saved; other instances catch up later:", error)
  }
}

/**
 * Shares this process's copy again when the marker shows none newer. Each upload is ~160 KB, and
 * the marker is read from memory for a few seconds, so requests in that time share one upload.
 */
function republish(view: View) {
  if (publishing || Date.now() < publishRetryAt) return
  publishing = sharedSourceCache()
    .publish(EXAMPLES_VIEW_KEY, encode(view), CHANGE_RECORDS.examples, view.revision)
    .then((wrote) => {
      // Redis holds a copy as new under a missing or older marker: leave it for a while.
      if (!wrote) publishRetryAt = Date.now() + EXAMPLES_VIEW_RETRY_MS
    })
    .catch((error: unknown) => {
      publishRetryAt = Date.now() + EXAMPLES_VIEW_RETRY_MS
      if (!(error instanceof StoreUnreachableError)) throw error
    })
    .finally(() => {
      publishing = undefined
    })
  runInBackground(publishing)
}

async function readSharedCopy() {
  try {
    return decode(await sharedSourceCache().readShared(EXAMPLES_VIEW_KEY))
  } catch (error) {
    if (!(error instanceof StoreUnreachableError)) throw error
    return null
  }
}

/** The examples' change marker, from the stamps read every few seconds; null without Redis. */
async function examplesMarker() {
  try {
    return await sharedSourceCache().changeMarker(CHANGE_RECORDS.examples)
  } catch (error) {
    if (!(error instanceof StoreUnreachableError)) throw error
    return null
  }
}

/** Reads the view from Neon, keeps it, and shares it. */
async function reload(connection: Connection) {
  const view = adopt(await readFromDatabase(connection))
  verified = true
  await publish(view)
  return view
}

/**
 * A fresh process: the shared copy when there is one, else Neon, which only this case waits on.
 * With neither, it asks Redis again only once the marker moves or the retry wait is over.
 */
function loadCold(): Promise<View | null> {
  loading ??= (async () => {
    const connection = database()
    const waiting = !connection || Date.now() < retryAt
    const marker = await examplesMarker()
    if (waiting && missing?.marker === marker && Date.now() < missing.until) return null

    const copy = await readSharedCopy()
    if (copy) {
      missing = undefined
      return adopt(copy)
    }

    if (waiting) {
      missing = { marker, until: Date.now() + EXAMPLES_VIEW_RETRY_MS }
      return null
    }
    try {
      return await reload(connection)
    } catch (error) {
      retryAt = Date.now() + EXAMPLES_VIEW_RETRY_MS
      console.warn("[examples] couldn't load the examples:", error)
      return null
    }
  })().finally(() => {
    loading = undefined
  })

  return loading
}

/** Brings this process up to `revision`, from the shared copy when it's that new, else from Neon. */
function catchUp(revision: number) {
  catchingUp ??= (async () => {
    if (Date.now() < retryAt) return
    const copy = await readSharedCopy()
    if (copy && copy.revision >= revision) {
      adopt(copy)
      return
    }
    const connection = database()
    if (!connection) return
    // Neon behind the marker, as when another dataset shares this Redis: wait before reading
    // Neon again, rather than on every request.
    if ((await reload(connection)).revision < revision)
      retryAt = Date.now() + EXAMPLES_VIEW_RETRY_MS
  })()
    .catch((error: unknown) => {
      retryAt = Date.now() + EXAMPLES_VIEW_RETRY_MS
      console.warn("[examples] couldn't catch up with another instance's change:", error)
    })
    .finally(() => {
      catchingUp = undefined
    })

  return catchingUp
}

/**
 * Compares the view with Neon's revision once per process, in the background, and again after a
 * rebuild fails. A change saved to Neon whose shared copy never landed, because Redis was down
 * and the process that saved it restarted, would otherwise wait for the next write.
 */
function verify() {
  const connection = database()
  if (verified || verifying || !connection || Date.now() < retryAt) return

  verifying = (async () => {
    const [found] = await selectRevision(connection.db, CHANGE_RECORDS.examples)
    // `reload` marks it verified once it has the newer view, so a failed one is tried again.
    if (found && current && found.revision > current.revision) await reload(connection)
    else verified = true
  })()
    .catch((error: unknown) => {
      retryAt = Date.now() + EXAMPLES_VIEW_RETRY_MS
      console.warn("[examples] couldn't compare the examples with Neon:", error)
    })
    .finally(() => {
      verifying = undefined
    })
  runInBackground(verifying)
}

/**
 * The examples the page shows, from memory. The marker in the stamps hash, read every few seconds
 * anyway, says when another instance changed them; a request never waits on Neon then.
 */
export async function examplesView(): Promise<XPostsPayload | null> {
  if (!current) {
    const view = await loadCold()
    verify()
    return view?.payload ?? null
  }

  try {
    const marker = await sharedSourceCache().changeMarker(CHANGE_RECORDS.examples)
    const revision = marker == null ? Number.NaN : Number(marker)
    if (revision > current.revision) runInBackground(catchUp(revision))
    // A missing or older marker means a publish failed: this process's copy is the newest.
    else if (!(revision >= current.revision)) republish(current)
  } catch (error) {
    if (!(error instanceof StoreUnreachableError)) throw error
  }
  verify()

  return current.payload
}

/**
 * After a write: reads the new view from Neon, keeps it and shares it with the other instances.
 * The write already happened, so a failure here is only logged, and the view is compared with
 * Neon again once the retry wait is over.
 */
export async function refreshView(connection: Connection) {
  try {
    await reload(connection)
  } catch (error) {
    // Checked again once the retry wait is over, so the change shows without another write.
    verified = false
    retryAt = Date.now() + EXAMPLES_VIEW_RETRY_MS
    console.warn("[examples] saved, but the examples weren't rebuilt:", error)
  }
}

/** Forgets the view, for tests. */
export function forgetView() {
  current = undefined
  loading = undefined
  catchingUp = undefined
  retryAt = 0
  missing = undefined
  verified = false
  verifying = undefined
  publishing = undefined
  publishRetryAt = 0
}
