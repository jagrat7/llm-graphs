import { createFileRoute } from "@tanstack/react-router"

import { NO_STORE } from "#/packages/contracts"
import { benchmarkActivity } from "#/server/api/models"

export const Route = createFileRoute("/api/models/benchmarks")({
  server: {
    handlers: {
      GET: async () =>
        Response.json(await benchmarkActivity(), { headers: { "Cache-Control": NO_STORE } }),
    },
  },
})
