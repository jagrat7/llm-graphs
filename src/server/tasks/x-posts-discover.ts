import { serverFetch } from "nitro/app"
import { defineTask } from "nitro/task"

function isProduction() {
  return (
    process.env.RAILWAY_ENVIRONMENT_NAME === "production" || process.env.VERCEL_ENV === "production"
  )
}

/**
 * Runs daily from `scheduledTasks` in `vite.config.ts`, in production only. It calls the discover
 * route in-process, since TanStack Start's server code only runs inside a request.
 */
export default defineTask({
  meta: { name: "x-posts:discover", description: "Search X for new example posts" },
  async run() {
    if (!isProduction()) {
      console.info("[x-posts] discovery skipped: it runs only in production")
      return { result: "skipped" }
    }

    const response = await serverFetch("/api/x-posts/discover", {
      headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
    })
    if (!response.ok) {
      throw new Error(`discovery answered ${response.status}: ${await response.text()}`)
    }
    return { result: "done" }
  },
})
