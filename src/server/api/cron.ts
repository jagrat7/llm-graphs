import { env } from "#/env"

/**
 * The answer to a scheduled route's caller without `Authorization: Bearer $CRON_SECRET`, or null
 * for one with it.
 */
export function refuseUnscheduled(request: Request) {
  if (!env.CRON_SECRET) return new Response("Scheduled jobs aren't set up", { status: 503 })
  if (request.headers.get("Authorization") !== `Bearer ${env.CRON_SECRET}`) {
    return new Response("Unauthorized", { status: 401 })
  }
  return null
}

const ERRORS_LOGGED = 50

/** Logs what failed in a run: its caller drops the report, and only the count is saved. */
export function logErrors(job: string, errors: ReadonlyArray<string>) {
  for (const error of errors.slice(0, ERRORS_LOGGED)) console.warn(`[x-posts] ${job}: ${error}`)
  const more = errors.length - ERRORS_LOGGED
  if (more > 0) console.warn(`[x-posts] ${job}: and ${more} more errors`)
}
