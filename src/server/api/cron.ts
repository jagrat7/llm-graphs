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
