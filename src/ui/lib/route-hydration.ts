import { useLayoutEffect } from "react"

import type { AnyRouter } from "@tanstack/react-router"

/** Long enough for a slow phone to hydrate a page, short enough that a stuck mark costs little. */
const LONGEST_WAIT_MS = 4000

let markRouteHydrated = () => {}

/**
 * Settles once the first page's route has hydrated. The root outlet wraps every route in
 * Suspense, and until that boundary hydrates, React may hydrate it once more with the page
 * being left. A navigation that lands first has cleared that page's match, so the page reads
 * a match that is gone and React redraws the whole root (TanStack/router#8198, fixed upstream
 * by TanStack/router#8576, unreleased). It also settles after a few seconds, so a page that
 * never marks it can't hold navigation for long.
 */
const routeHydrated: Promise<void> =
  typeof document === "undefined"
    ? Promise.resolve()
    : new Promise((resolve) => {
        markRouteHydrated = resolve
        setTimeout(resolve, LONGEST_WAIT_MS)
      })

/**
 * Call in each page's component. Its layout effect runs in the commit that hydrates its route,
 * so navigation goes through before the browser paints.
 */
export function useMarkRouteHydrated() {
  useLayoutEffect(() => markRouteHydrated(), [])
}

/** Holds the router's navigations until the first page's route has hydrated, then steps aside. */
export function holdNavigationUntilRouteHydrated(router: AnyRouter) {
  if (typeof document === "undefined") return

  const release = router.history.block({
    blockerFn: async () => {
      await routeHydrated
      return false
    },
    // Holding is not blocking: leaving the site never asks for confirmation.
    enableBeforeUnload: false,
  })

  void routeHydrated.then(release)
}
