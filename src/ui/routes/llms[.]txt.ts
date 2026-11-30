import { createFileRoute } from "@tanstack/react-router"

import { api } from "#/server/api"
import { llmsTxt } from "#/ui/lib/llms-txt"
import { publicOrigin } from "#/ui/lib/public-origin"

/** The site described for AI agents, so they can pick a chart's options and hand back a link. */
export const Route = createFileRoute("/llms.txt")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const [info, snapshot] = await Promise.all([api.providers.info(), api.models.snapshot()])

        return new Response(llmsTxt(info, snapshot, publicOrigin(request)), {
          headers: {
            "Content-Type": "text/markdown; charset=utf-8",
            // Changes only when a source refreshes, so Vercel's CDN answers most requests.
            "CDN-Cache-Control": "max-age=600, stale-while-revalidate=3600",
          },
        })
      },
    },
  },
})
