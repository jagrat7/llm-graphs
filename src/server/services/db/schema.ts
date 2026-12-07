import {
  bigint,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
} from "drizzle-orm/pg-core"

const at = (name: string) => timestamp(name, { withTimezone: true, mode: "string" })

/**
 * Every example post kept, shown or not, with the content last loaded from its site. Source and
 * category are text, not enums, so an older build skips a value it doesn't know.
 */
export const posts = pgTable("posts", {
  /** X's numeric id, a Bluesky post's record key, or `hn:` and an item id. */
  id: text().primaryKey(),
  /** "x", "bluesky" or "hn". */
  source: text().notNull(),
  url: text().notNull().unique(),
  /** The author block list's name for the poster: a handle, a DID, or `hn:` and a username. */
  authorKey: text("author_key").notNull(),
  /** A Bluesky poster's handle, so blocking it holds even when its DID can't be resolved. */
  authorHandle: text("author_handle"),
  model: text().notNull(),
  modelName: text("model_name").notNull(),
  category: text().notNull(),
  alt: text().notNull(),
  pOutput: real("p_output").notNull(),
  /** Likes on X and Bluesky, points on Hacker News: what ranks it. */
  score: integer().notNull(),
  postedAt: at("posted_at"),
  foundAt: at("found_at").notNull(),
  /** The post as the page draws it. Null until it first loads, and again once it's gone. */
  content: jsonb(),
  /** When the content last loaded. */
  loadedAt: at("loaded_at"),
  /** When a load was last tried. */
  checkedAt: at("checked_at"),
  failures: smallint().notNull().default(0),
  /** Runs in a row whose load said the post no longer exists. */
  goneSignals: smallint("gone_signals").notNull().default(0),
  goneAt: at("gone_at"),
  lastError: text("last_error"),
})

/** Posts and authors the page never shows. `kind` is "post" or "author". */
export const blocks = pgTable(
  "blocks",
  {
    kind: text().notNull(),
    key: text().notNull(),
    blockedAt: at("blocked_at").notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.kind, table.key] })],
)

/** Posts discovery already looked at, under the filters version that turned them down. */
export const seenPosts = pgTable("seen_posts", {
  id: text().primaryKey(),
  filters: smallint().notNull(),
  seenAt: at("seen_at").notNull().defaultNow(),
})

export const discoveryRuns = pgTable("discovery_runs", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  at: at("at").notNull(),
  /** "search" or "submitted". */
  source: text().notNull(),
  model: text(),
  searches: integer().notNull(),
  candidates: integer().notNull(),
  screened: integer().notNull(),
  accepted: integer().notNull(),
  errors: integer().notNull(),
})

/** A graph tab's pinned models, overriding the pins in code. No row leaves the tab to the code. */
export const graphPins = pgTable("graph_pins", {
  tab: text().primaryKey(),
  models: text().array().notNull(),
})

/**
 * Counts the changes to each record ("examples", "graph-pins"), so a copy can say which change
 * it holds. A database without these rows hasn't been migrated, which is never read as empty.
 */
export const revisions = pgTable("revisions", {
  record: text().primaryKey(),
  revision: bigint({ mode: "number" }).notNull(),
})

/** One row per scheduled run, so of several instances only the first to claim a slot runs it. */
export const jobRuns = pgTable(
  "job_runs",
  {
    job: text().notNull(),
    slot: text().notNull(),
    startedAt: at("started_at").notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.job, table.slot] })],
)
