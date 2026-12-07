import { defineTask } from "nitro/task"

import { callScheduled, currentSlot, isProduction } from "./scheduled-call"

/**
 * Runs daily from `scheduledTasks` in `vite.config.ts`, in production only: searches for new
 * posts, then loads every kept post again for its counts.
 */
export default defineTask({
  meta: {
    name: "x-posts:discover",
    description: "Search X, Bluesky and Hacker News for new example posts, then refresh every post",
  },
  async run() {
    if (!isProduction()) {
      console.info("[x-posts] discovery skipped: it runs only in production")
      return { result: "skipped" }
    }

    const slot = currentSlot()
    await callScheduled("/api/x-posts/discover", slot)
    await callScheduled("/api/x-posts/refresh?scope=all", slot)
    return { result: "done" }
  },
})
