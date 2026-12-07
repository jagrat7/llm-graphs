import { createFileRoute } from "@tanstack/react-router"

import { taggedSnapshot } from "#/server/api/models"
import { taggedJson } from "#/ui/lib/http-cache"

/**
 * The whole snapshot as plain JSON, for agents and scripts; pages fetch it in parts. A server
 * function's wire format tags every value, which nearly doubles a payload this size.
 */
export const Route = createFileRoute("/api/models/snapshot")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { tag, snapshot } = await taggedSnapshot()

        return taggedJson(request, tag, () => snapshot)
      },
    },
  },
})
