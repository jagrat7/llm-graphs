import { queryOptions } from "@tanstack/react-query"

import { api } from "#/server/api"

/** The graph tabs' pins set through the MCP. Never stale, so the opening picks only change on reload. */
export const graphPinsQuery = queryOptions({
  queryKey: ["graphs", "pins"],
  queryFn: () => api.graphs.pins(),
  staleTime: Infinity,
  gcTime: Infinity,
})
