/**
 * Nitro tasks and when they run, in UTC. Each route claims its hour in Neon's `job_runs`, so
 * with several servers only one runs it.
 */
export const SCHEDULED_TASKS = {
  /** Discovery, then every kept post loads again. */
  discover: { name: "x-posts:discover", cron: "0 6 * * *" },
  /** The last week's posts, and any not loaded or maybe gone, load again. */
  refresh: { name: "x-posts:refresh", cron: "0 18 * * *" },
} as const
