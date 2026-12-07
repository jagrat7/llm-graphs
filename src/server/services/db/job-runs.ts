import { lt } from "drizzle-orm"

import type { Connection } from "./client"
import { jobRuns } from "./schema"

const KEEP_MS = 30 * 24 * 60 * 60 * 1000

/**
 * Claims `job`'s run in `slot`, such as the hour it was scheduled for. Of several instances
 * running the same schedule, only the first to claim a slot gets true.
 */
export async function claimRun(
  connection: Connection,
  job: string,
  slot: string,
  now = Date.now(),
) {
  const { db } = connection
  const [claimed] = await connection.atomic([
    db.insert(jobRuns).values({ job, slot }).onConflictDoNothing().returning({ job: jobRuns.job }),
    db.delete(jobRuns).where(lt(jobRuns.startedAt, new Date(now - KEEP_MS).toISOString())),
  ])
  return claimed.length > 0
}
