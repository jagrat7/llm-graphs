import { createFileRoute } from "@tanstack/react-router"

import { NO_STORE } from "#/packages/contracts"

export const Route = createFileRoute("/api/health")({
  server: {
    handlers: {
      GET: () => new Response("ok", { headers: { "Cache-Control": NO_STORE } }),
    },
  },
})
