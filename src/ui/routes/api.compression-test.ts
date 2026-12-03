import { createFileRoute } from "@tanstack/react-router"

const BODY = "Staging compression test. Each line repeats so it compresses well.\n".repeat(800)

/**
 * Temporary, for staging only: the same text body with or without `Vary: Accept-Encoding` and
 * `Content-Length`, to find which one Railway's edge needs before it compresses a response.
 */
export const Route = createFileRoute("/api/compression-test")({
  server: {
    handlers: {
      GET: ({ request }) => {
        const params = new URL(request.url).searchParams
        const headers = new Headers({ "Content-Type": "text/plain; charset=utf-8" })

        if (params.get("vary") === "1") headers.set("Vary", "Accept-Encoding")
        if (params.get("length") === "1") headers.set("Content-Length", String(BODY.length))

        return new Response(BODY, { headers })
      },
    },
  },
})
