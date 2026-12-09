import { eq, sql } from "drizzle-orm"

import type { Database } from "./client"
import { revisions } from "./schema"

export const selectRevision = (db: Database, record: string) =>
  db.select({ revision: revisions.revision }).from(revisions).where(eq(revisions.record, record))

/** Counts one more change to `record`. It updates nothing in a database that wasn't migrated. */
export const bumpRevision = (db: Database, record: string) =>
  db
    .update(revisions)
    .set({ revision: sql`${revisions.revision} + 1` })
    .where(eq(revisions.record, record))
    .returning({ revision: revisions.revision })
