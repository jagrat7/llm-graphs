import { createFileRoute } from "@tanstack/react-router"

import { BENCHMARK_ARCHIVE_PARAM, NO_STORE } from "#/packages/contracts"
import { benchmarkActivity, benchmarkArchive } from "#/server/api/models"

export const Route = createFileRoute("/api/models/benchmarks")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const name = new URL(request.url).searchParams.get(BENCHMARK_ARCHIVE_PARAM)
        const data = name === null ? await benchmarkActivity() : await benchmarkArchive(name)
        return Response.json(data, {
          status: data ? 200 : 404,
          headers: { "Cache-Control": NO_STORE },
        })
      },
    },
  },
})
