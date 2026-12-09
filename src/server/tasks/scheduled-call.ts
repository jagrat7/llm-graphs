import { serverFetch } from "nitro/app"

export function isProduction() {
  return process.env.RAILWAY_ENVIRONMENT_NAME === "production"
}

/** This run's slot: the hour it was scheduled for, the same on every instance. */
export function currentSlot(now = new Date()) {
  return now.toISOString().slice(0, 13)
}

/**
 * Calls a scheduled route in-process, since TanStack Start's server code only runs inside a
 * request. The slot lets only one of several instances run it.
 */
export async function callScheduled(path: string, slot: string) {
  const separator = path.includes("?") ? "&" : "?"
  const response = await serverFetch(`${path}${separator}slot=${slot}`, {
    headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
  })
  if (!response.ok) throw new Error(`${path} answered ${response.status}: ${await response.text()}`)
}
