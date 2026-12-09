import { createFileRoute } from "@tanstack/react-router"

import { taggedSnapshotIndex } from "#/server/api/models"
import { taggedJson } from "#/ui/lib/http-cache"

/**
 * Names the parts of the snapshot being served, a few kilobytes. It changes whenever a part
 * does, so a browser asks each visit and gets a 304 until then.
 */
export const Route = createFileRoute("/api/models/snapshot-index")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { tag, index } = await taggedSnapshotIndex()

        return taggedJson(request, tag, () => index)
      },
    },
  },
})
