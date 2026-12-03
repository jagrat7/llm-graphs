import { useSyncExternalStore } from "react"

import type { Route } from "#/ui/routes/index"

type GraphSearch = (typeof Route)["types"]["fullSearchSchema"]

/** The graph a fresh page opens on, before the reader has looked at any other. */
export const DEFAULT_GRAPH_SEARCH = { x: "cost", y: "score" } as const

let lastGraph: GraphSearch | null = null
const listeners = new Set<() => void>()

/** Kept for this page load, so the header's Graphs link returns to the chart the reader left. */
export function rememberGraph(search: GraphSearch) {
  if (lastGraph === search) return
  lastGraph = search
  for (const notify of listeners) notify()
}

function subscribe(notify: () => void) {
  listeners.add(notify)

  return () => {
    listeners.delete(notify)
  }
}

/** The chart the reader last had open, or the default one; the server always sends the default. */
export function useLastGraph(): GraphSearch {
  return useSyncExternalStore(
    subscribe,
    () => lastGraph ?? DEFAULT_GRAPH_SEARCH,
    () => DEFAULT_GRAPH_SEARCH,
  )
}
