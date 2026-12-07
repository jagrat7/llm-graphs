import { createFileRoute } from "@tanstack/react-router"

import { snapshotPart } from "#/server/api/models"

const HASH = /^[0-9a-f]{32}$/

/**
 * One part of the snapshot, named by a hash of its content, so its address never serves
 * anything else: the browser and the CDN keep it for good. A part no recent version has is a
 * 404 the browser answers by reading the index again.
 */
export const Route = createFileRoute("/api/models/snapshot-part/$hash")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const body = HASH.test(params.hash) ? await snapshotPart(params.hash) : null
        if (body == null) {
          return new Response("No such part", {
            status: 404,
            headers: { "Cache-Control": "no-store" },
          })
        }

        return new Response(body, {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "public, max-age=31536000, immutable",
          },
        })
      },
    },
  },
})
