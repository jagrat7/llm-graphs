import { useSyncExternalStore } from "react"

const COARSE_POINTER_QUERY = "(pointer: coarse)"
/**
 * How far past a mark's own edge a finger still picks it, the nearest mark winning. With a
 * marker's half width it comes to about 22px each way, a 44px target.
 */
const TOUCH_REACH = 15

function subscribe(onChange: () => void) {
  const media = window.matchMedia(COARSE_POINTER_QUERY)

  media.addEventListener("change", onChange)

  return () => media.removeEventListener("change", onChange)
}

/** A finger's reach around a 2D chart's marks. A mouse has none: it inspects only what it is on. */
export function usePointReach() {
  const coarse = useSyncExternalStore(
    subscribe,
    () => window.matchMedia(COARSE_POINTER_QUERY).matches,
    () => false,
  )

  return coarse ? TOUCH_REACH : 0
}
