import { useCallback, useSyncExternalStore } from "react"

/**
 * What the page is being read on, for code that has to know. Most of a phone's layout needs none
 * of this: `max-sm:` and `pointer-coarse:` classes decide it, and the control sizes in
 * `styles.css` grow to a finger's by themselves, so the server's HTML is already right.
 *
 * Three questions sound alike and have different answers:
 * - `usePhoneLayout`: is the page narrow enough for the phone's layout? Any narrow window is, and
 *   a phone held sideways isn't.
 * - `useTouch`: is the reader pointing with a finger? A tablet's is, at any width.
 * - `usePhone` in `device.ts`: is the device a phone? The server can answer it, so it picks what a
 *   page opens with, never how it is laid out.
 */

/** Tailwind's `sm`, in px: narrower than this is a phone's layout. */
export const PHONE_LAYOUT_WIDTH = 640

/** A media query's present answer. The server has no screen to ask, so its HTML takes `onServer`. */
export function useMediaQuery(query: string, onServer = false) {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const media = window.matchMedia(query)
      media.addEventListener("change", onChange)

      return () => media.removeEventListener("change", onChange)
    },
    [query],
  )

  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => onServer,
  )
}

export function usePhoneLayout() {
  // In rem, as Tailwind writes it, so a reader's larger text moves both together.
  return useMediaQuery(`(width < ${PHONE_LAYOUT_WIDTH / 16}rem)`)
}

export function useTouch() {
  return useMediaQuery("(pointer: coarse)")
}
