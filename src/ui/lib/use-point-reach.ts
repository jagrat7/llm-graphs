import { useTouch } from "#/ui/lib/viewport"

/**
 * How far past a mark's own edge a finger still picks it, the nearest mark winning. With a
 * marker's half width it comes to about 22px each way, a 44px target.
 */
const TOUCH_REACH = 15

/** A finger's reach around a 2D chart's marks. A mouse has none: it inspects only what it is on. */
export function usePointReach() {
  return useTouch() ? TOUCH_REACH : 0
}
