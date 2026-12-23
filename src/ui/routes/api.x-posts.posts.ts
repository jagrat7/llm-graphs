import { createFileRoute } from "@tanstack/react-router"

import { taggedPosts } from "#/server/api/x-posts"
import { taggedJson } from "#/ui/lib/http-cache"
import { NO_STORE } from "#/packages/contracts"

/**
 * Every post on the examples page. They change a few times a day, so a browser asks each visit
 * and gets a 304 until then. While they can't be read it's a 503, so a page that has some keeps
 * them.
 */
export const Route = createFileRoute("/api/x-posts/posts")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const tagged = await taggedPosts()
        if (tagged == null) {
          return new Response("The examples can't be read right now", {
            status: 503,
            headers: { "Cache-Control": NO_STORE },
          })
        }

        return taggedJson(request, tagged.tag, () => tagged.posts)
      },
    },
  },
})
