import { defineTask } from "nitro/task"

import { SCHEDULED_TASKS } from "#/packages/contracts"

import { callScheduled, currentSlot, isProduction } from "./scheduled-call"

/**
 * Runs every evening from `scheduledTasks` in `vite.config.ts`, in production only: loads the
 * last week's posts again, and any not loaded yet or that may be gone.
 */
export default defineTask({
  meta: {
    name: SCHEDULED_TASKS.refresh.name,
    description: "Refresh the last week's example posts and any that may be gone",
  },
  async run() {
    if (!isProduction()) {
      console.info("[x-posts] refresh skipped: it runs only in production")
      return { result: "skipped" }
    }

    await callScheduled("/api/x-posts/refresh?scope=recent", currentSlot())
    return { result: "done" }
  },
})
