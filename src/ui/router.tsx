import { createRouter as createTanStackRouter } from "@tanstack/react-router"
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query"

import { getContext } from "./components/integrations/tanstack-query/root-provider"
import { routeTree } from "./routeTree.gen"
import { holdNavigationUntilRouteHydrated } from "./lib/route-hydration"

export function getRouter() {
  const context = getContext()

  const router = createTanStackRouter({
    routeTree,
    context,
    scrollRestoration: true,
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
  })

  setupRouterSsrQueryIntegration({ router, queryClient: context.queryClient })
  holdNavigationUntilRouteHydrated(router)

  return router
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
  interface HistoryState {
    /** Set by a Sources dialog graph link, which promises a chart with models on it. */
    graphShortcut?: boolean
  }
}
