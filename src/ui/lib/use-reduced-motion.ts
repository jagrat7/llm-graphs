import { useMediaQuery } from "#/ui/lib/viewport"

/** Still until the browser says otherwise, so nothing moves for a reader who asked it not to. */
export function useReducedMotion() {
  return useMediaQuery("(prefers-reduced-motion: reduce)", true)
}
