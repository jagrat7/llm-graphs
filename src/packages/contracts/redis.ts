import { DAY_MS, SECOND_MS } from "./time"

/** Where a source keeps its last good payload: version the last part when its meaning changes. */
export function sourceCacheKey(name: string) {
  return `llm-scores:source:${name}`
}
/** One hash of every source's last fetch time, so a reader can tell what changed in one read. */
export const SOURCE_STAMPS_KEY = "llm-scores:sources"
/** The mentions sources' cached counts: posts naming each recent model on Bluesky, and on Hacker News. */
export const BLUESKY_MENTIONS_KEY = "llm-scores:source:bluesky:mentions:7d:v1"
export const HACKER_NEWS_MENTIONS_KEY = "llm-scores:source:hacker-news:mentions:7d:v1"
/** A stamps hash field: `changed:<record>` moves whenever that record changes outside the cache. */
export const CHANGE_MARKER_PREFIX = "changed:"
/** A stamps hash field: `<cache key>:checked` says when a refresh last found the same content. */
export const CHECKED_SUFFIX = ":checked"
/** The records whose changes show as `changed:<record>` markers. */
export const CHANGE_RECORDS = { graphPins: "graph-pins", examples: "examples" } as const

/**
 * One field per graph tab, so changing one tab's pins never rewrites another's. Pages read them
 * here; Neon keeps the copy that outlives Redis.
 */
export const GRAPH_PINS_KEY = "llm-scores:graph-pins:v1"
/** The built examples, shared so a fresh server needn't wake Neon. Gzipped: it's ~0.5 MB of JSON. */
export const EXAMPLES_VIEW_KEY = "llm-scores:examples-view:v1"

/** One hash per deploy holding its snapshot's index field and one field per part, by hash. */
export function snapshotPartsKey(buildId: string) {
  return `llm-scores:snapshot-parts:${buildId}`
}
/** The snapshot parts hash's field naming the version its parts make up; every other field is a part. */
export const SNAPSHOT_INDEX_FIELD = "index"
/** A deploy's shared parts outlive it briefly; the next deploy builds and stores its own. */
export const SNAPSHOT_PARTS_TTL_SECONDS = (7 * DAY_MS) / SECOND_MS

/** Where the examples lived in Redis before Neon. */
export const LEGACY_REDIS_KEYS = {
  record: "llm-scores:x-posts:discovered:v1",
  examples: "llm-scores:x-posts:v5",
  pins: GRAPH_PINS_KEY,
}

/** OpenRouter's daily and weekly-coding rankings with the names of the models in them, as one payload. */
export const OPENROUTER_USAGE_KEY = "llm-scores:source:openRouter:usage:v1"
/** Every model OpenRouter lists, so the examples can take one before any board ranks it. */
export const OPENROUTER_MODELS_KEY = "llm-scores:source:openRouter:models:v1"
/** Vercel AI Gateway's public leaderboard export, as the Usage page reads it. */
export const VERCEL_USAGE_KEY = "llm-scores:source:vercel:leaderboard:v1"
/** T3 Code's share of turns per model, as Priors publishes it. */
export const T3_CODE_USAGE_KEY = "llm-scores:source:t3Code:usage:v1"
