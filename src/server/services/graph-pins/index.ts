import { eq } from "drizzle-orm"
import { z } from "zod"

import { sharedSourceCache, StoreUnreachableError } from "../cache/cache"
import { database } from "../db/client"
import { bumpRevision } from "../db/revisions"
import { graphPins } from "../db/schema"

/**
 * One field per graph tab, so changing one tab's pins never rewrites another's. Pages read them
 * here; Neon keeps the copy that outlives Redis.
 */
const PINS_KEY = "llm-scores:graph-pins:v1"
const CHANGE_RECORD = "graph-pins"

const tabPinsSchema = z.array(z.string())

/** Each graph tab's pinned model ids, for the tabs whose pins were set here rather than in code. */
export type GraphPins = Record<string, ReadonlyArray<string>>

const RESTORE_RETRY_MS = 60_000
let restoreRetryAt = 0
/** One restore at a time, however many requests find the marker missing together. */
let restoring: Promise<string | null> | undefined
let latest: { marker: string | null; pins: GraphPins } | undefined

/** A tab whose pins this build can't read keeps the pins in code; the other tabs are unaffected. */
function parseTabPins(raw: unknown) {
  const value = typeof raw === "string" ? safeJson(raw) : raw
  const parsed = tabPinsSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

async function readStored(): Promise<GraphPins> {
  const stored = (await sharedSourceCache().readSharedHash(PINS_KEY)) ?? {}

  return Object.fromEntries(
    Object.entries(stored).flatMap(([tab, raw]) => {
      const pins = parseTabPins(raw)
      return pins == null ? [] : [[tab, pins]]
    }),
  )
}

/** Saves the pins in Neon first, so Redis never holds pins Neon would lose. */
async function saveToDatabase(tab: string, models: ReadonlyArray<string> | null) {
  const connection = database()
  if (!connection) return
  const { db } = connection
  await connection.atomic([
    models == null
      ? db.delete(graphPins).where(eq(graphPins.tab, tab))
      : db
          .insert(graphPins)
          .values({ tab, models: [...models] })
          .onConflictDoUpdate({ target: graphPins.tab, set: { models: [...models] } }),
    bumpRevision(db, CHANGE_RECORD),
  ])
}

/**
 * Redis without a pins marker lost them, or never had them: puts back the tabs Neon has and Redis
 * lacks, and marks the pins changed, so this happens once. Answers the marker, or null without
 * a database.
 */
function restoreFromDatabase() {
  restoring ??= restoreOnce().finally(() => {
    restoring = undefined
  })
  return restoring
}

async function restoreOnce() {
  const connection = database()
  if (!connection || Date.now() < restoreRetryAt) return null
  try {
    const rows = await connection.db.select().from(graphPins)
    const cache = sharedSourceCache()
    if (rows.length > 0) {
      await cache.fillSharedHash(
        PINS_KEY,
        Object.fromEntries(rows.map((row) => [row.tab, JSON.stringify(row.models)])),
      )
    }
    return await cache.markChanged(CHANGE_RECORD)
  } catch (error) {
    if (error instanceof StoreUnreachableError) throw error
    restoreRetryAt = Date.now() + RESTORE_RETRY_MS
    console.warn("[graph-pins] couldn't read the pins from Neon:", error)
    return null
  }
}

export const GraphPinsService = {
  /**
   * The pins from memory, read again only once a change is marked. With the store unreachable
   * it answers the last pins read, or none, which leaves every tab to the pins in code.
   */
  async read(): Promise<GraphPins> {
    try {
      let marker: string | null = await sharedSourceCache().changeMarker(CHANGE_RECORD)
      if (marker == null) marker = await restoreFromDatabase()
      if (latest?.marker !== marker) latest = { marker, pins: await readStored() }
      return latest.pins
    } catch (error) {
      if (!(error instanceof StoreUnreachableError)) throw error
      return latest?.pins ?? {}
    }
  },

  /** Replaces one tab's pins; null hands the tab back to the pins in code. Answers what's stored. */
  async set(tab: string, models: ReadonlyArray<string> | null) {
    await saveToDatabase(tab, models)
    const cache = sharedSourceCache()
    await cache.writeSharedHashField(PINS_KEY, tab, models == null ? null : JSON.stringify(models))
    latest = { marker: await cache.markChanged(CHANGE_RECORD), pins: await readStored() }

    return latest.pins
  },
}
