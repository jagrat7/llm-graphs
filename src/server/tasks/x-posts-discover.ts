import { defineTask } from "nitro/task"

import { SCHEDULED_TASKS } from "#/packages/contracts"

import { callScheduled, currentSlot, isProduction } from "./scheduled-call"

/**
 * Runs daily from `scheduledTasks` in `vite.config.ts`, in production only: searches for new
 * posts, then loads every kept post again for its counts.
 */
export default defineTask({
  meta: {
    name: SCHEDULED_TASKS.discover.name,
    description: "Search X, Bluesky and Hacker News for new example posts, then refresh every post",
  },
  async run() {
    if (!isProduction()) {
      console.info("[x-posts] discovery skipped: it runs only in production")
      return { result: "skipped" }
    }

    const slot = currentSlot()
    // The refresh doesn't depend on the search, so a failed search mustn't skip it.
    const discovery = await callScheduled("/api/x-posts/discover", slot).then(
      () => undefined,
      (error: unknown) => (error instanceof Error ? error : new Error(String(error))),
    )
    await callScheduled("/api/x-posts/refresh?scope=all", slot)
    if (discovery) throw discovery
    return { result: "done" }
  },
})
