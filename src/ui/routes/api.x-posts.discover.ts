import { createFileRoute } from "@tanstack/react-router"

import { refuseUnscheduled } from "#/server/api/cron"
import { claimScheduledRun, discoverPosts } from "#/server/api/x-posts"

/**
 * Called daily by the `x-posts:discover` Nitro task, and by hand, with `Authorization: Bearer
 * $CRON_SECRET`. The task passes `?slot=`, so of several instances only one searches.
 */
export const Route = createFileRoute("/api/x-posts/discover")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const refused = refuseUnscheduled(request)
        if (refused) return refused
        const slot = new URL(request.url).searchParams.get("slot")
        if (slot && !(await claimScheduledRun("discover", slot))) {
          return Response.json({ skipped: "another instance runs this one" })
        }

        const report = await discoverPosts()
        console.info(
          `[x-posts] discovery: ${report.searches} searches, ${report.candidates} new posts, ${report.screened} screened, ${report.accepted.length} accepted, ${report.errors.length} errors`,
        )
        const everySearchFailed = report.searches === 0 && report.errors.length > 0
        return Response.json(report, { status: everySearchFailed ? 502 : 200 })
      },
    },
  },
})
