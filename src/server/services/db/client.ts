import { neon } from "@neondatabase/serverless"
import type { BatchItem, BatchResponse } from "drizzle-orm/batch"
import { drizzle } from "drizzle-orm/neon-http"
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core"

import { env } from "#/env"

import * as schema from "./schema"

export type Database = PgDatabase<PgQueryResultHKT, typeof schema>

type Queries = Readonly<[BatchItem<"pg">, ...Array<BatchItem<"pg">>]>

export type Connection = {
  db: Database
  /** Runs the queries, all built on `db`, as one transaction: all of them apply, or none. */
  atomic<T extends Queries>(queries: T): Promise<BatchResponse<T>>
}

/** Neon's HTTP driver can't hold a transaction open, but runs a batch as one. */
function neonConnection(url: string): Connection {
  const db = drizzle({ client: neon(url), schema })
  return { db, atomic: (queries) => db.batch(queries) }
}

let connection: Connection | null | undefined

/** The database, or null when `DATABASE_URL` isn't set, as in CI. */
export function database(): Connection | null {
  connection ??= env.DATABASE_URL ? neonConnection(env.DATABASE_URL) : null
  return connection
}

/** The database, for a caller that can't do without it. */
export function requireDatabase(): Connection {
  const found = database()
  if (!found) throw new Error("DATABASE_URL isn't set, so the examples can't be changed")
  return found
}

/** Swaps the database for tests; null forgets the swap. */
export function useDatabase(swapped: Connection | null) {
  connection = swapped ?? undefined
}
