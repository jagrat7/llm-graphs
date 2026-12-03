import { useEffect } from "react"

const SETTLE_MS = 2000
const READER_EVENTS = ["wheel", "touchstart", "keydown", "pointerdown"] as const

/**
 * Keeps the element a link's #anchor names at the top while the page settles after it loads. The
 * browser jumps to it in the server's HTML, then hydration grows content above it, such as a
 * "Show more" toggle, and pushes it down. It lets go once the reader scrolls, clicks or types.
 */
export function useHashScroll() {
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1))
    const target = id ? document.getElementById(id) : null

    if (target == null) return undefined

    const observer = new ResizeObserver(() =>
      target.scrollIntoView({ block: "start", behavior: "instant" }),
    )
    const stop = () => {
      observer.disconnect()
      clearTimeout(timer)
      for (const type of READER_EVENTS) window.removeEventListener(type, stop)
    }
    const timer = setTimeout(stop, SETTLE_MS)

    observer.observe(document.body)
    for (const type of READER_EVENTS) window.addEventListener(type, stop, { passive: true })

    return stop
  }, [])
}
