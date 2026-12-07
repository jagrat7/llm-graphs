import { PGlite } from "@electric-sql/pglite"
import { getTableName, sql } from "drizzle-orm"
import type { BatchResponse } from "drizzle-orm/batch"
import { drizzle } from "drizzle-orm/pglite"
import { migrate } from "drizzle-orm/pglite/migrator"

import { useDatabase, type Connection } from "./client"
import * as schema from "./schema"

const RECORDS = ["examples", "graph-pins"]
const TABLES = [
  schema.posts,
  schema.blocks,
  schema.seenPosts,
  schema.discoveryRuns,
  schema.graphPins,
  schema.revisions,
  schema.jobRuns,
]

let migrated: Promise<ReturnType<typeof drizzle<typeof schema>>> | undefined

/** One migrated PGlite per test file: starting Postgres takes far longer than emptying it. */
function migratedDatabase() {
  migrated ??= (async () => {
    const db = drizzle({ client: new PGlite(), schema })
    await migrate(db, { migrationsFolder: new URL("./migrations", import.meta.url).pathname })
    return db
  })()
  return migrated
}

/**
 * An empty in-memory Postgres with every migration applied, in place of Neon, and the data copied
 * into it unless `copied` is false. Its queries run one after another rather than as a
 * transaction: PGlite has no batch, and tests don't race.
 */
export async function useTestDatabase({ copied = true } = {}) {
  const db = await migratedDatabase()
  const names = TABLES.map((table) => `"${getTableName(table)}"`).join(", ")
  await db.execute(sql.raw(`truncate ${names} restart identity`))
  if (copied) {
    await db.insert(schema.revisions).values(RECORDS.map((record) => ({ record, revision: 0 })))
  }

  const connection: Connection = {
    db,
    async atomic(batch) {
      const results: Array<unknown> = []
      for (const query of batch) {
        // A pg query builder is a promise of its result, which `Promise.resolve` takes up.
        results.push(await Promise.resolve(query))
      }
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- one result per query, in order
      return results as BatchResponse<typeof batch>
    },
  }
  useDatabase(connection)

  return { db, connection }
}
