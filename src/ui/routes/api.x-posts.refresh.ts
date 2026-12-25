import { createFileRoute } from "@tanstack/react-router"

import { logErrors, refuseUnscheduled } from "#/server/api/cron"
import { claimScheduledRun, refreshExamples } from "#/server/api/x-posts"

/**
 * Loads the kept posts again from their sites: `?scope=all` every post, `?scope=recent` the last
 * week's and any that may be gone. Called by the Nitro tasks, and by hand, with `Authorization:
 * Bearer $CRON_SECRET`. The tasks pass `?slot=`, so of several instances only one runs.
 */
export const Route = createFileRoute("/api/x-posts/refresh")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const refused = refuseUnscheduled(request)
        if (refused) return refused
        const params = new URL(request.url).searchParams
        const scope = params.get("scope")
        if (scope !== "all" && scope !== "recent") {
          return new Response("Give ?scope=all or ?scope=recent", { status: 400 })
        }
        const slot = params.get("slot")
        if (slot && !(await claimScheduledRun(`refresh-${scope}`, slot))) {
          return Response.json({ skipped: "another instance runs this one" })
        }

        const report = await refreshExamples(scope)
        console.info(
          `[x-posts] refresh (${scope}): ${report.checked} checked, ${report.updated} updated, ${report.failed} failed, ${report.gone} gone, ${report.skipped} skipped, ${report.refiled} models moved`,
        )
        logErrors(`refresh (${scope})`, report.errors)
        if (report.broken.length > 0) {
          console.error(`[x-posts] refresh is broken: ${report.broken.join("; ")}`)
        }
        const everyLoadFailed = report.checked > 0 && report.failed === report.checked
        const failed = everyLoadFailed || report.broken.length > 0
        return Response.json(report, { status: failed ? 502 : 200 })
      },
    },
  },
})
