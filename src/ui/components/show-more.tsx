import {
  createContext,
  startTransition,
  use,
  useId,
  useState,
  type FocusEvent,
  type MouseEvent,
  type ReactNode,
  type UIEvent,
} from "react"
import { flushSync } from "react-dom"

import { RiArrowDownSLine, RiArrowUpSLine } from "@remixicon/react"

import { Button } from "#/ui/components/ui/button"
import { cn } from "#/ui/lib/utils"

const CAP_CLASS = "max-h-[min(44rem,80dvh)]"
const FOCUSABLE = "a[href], button:not([disabled]), [tabindex]:not([tabindex='-1'])"

const FilledContext = createContext(true)

function whenIdle(task: () => void) {
  if (!("requestIdleCallback" in window)) {
    const timer = setTimeout(task, 200)
    return () => clearTimeout(timer)
  }
  const handle = requestIdleCallback(task, { timeout: 2000 })
  return () => cancelIdleCallback(handle)
}

/** Content below the cap that the server leaves out of the page. It renders once the browser is
    first idle, or sooner when the reader reaches for the toggle. */
export function ShowMoreRest({ children }: { children: ReactNode }) {
  return use(FilledContext) ? children : null
}

/** Caps its content at a set height with a faded edge and a toggle that opens the rest. Open, the
    toggle rides the bottom of the screen; closing from deep inside brings the toggle up under the
    header, with whatever follows right below it. Tabbing or finding text past the cap opens it. */
export function ShowMore({
  children,
  className,
}: {
  children: ReactNode
  /** Sets the closed height, as `max-h-*`. */
  className?: string
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [clipped, setClipped] = useState(false)
  const [filled, setFilled] = useState(false)

  function fill() {
    if (!filled) startTransition(() => setFilled(true))
  }

  // React 19 runs the returned cleanup instead of calling the ref with null. The cap is read off
  // a hidden element with the same height classes, so it stays current while the box is open.
  function watch(node: HTMLDivElement) {
    const [cap, box] = node.children
    const content = box?.firstElementChild
    const observer = new ResizeObserver(() => {
      const { paddingTop = "0", paddingBottom = "0" } = box ? getComputedStyle(box) : {}
      const padding = Number.parseFloat(paddingTop) + Number.parseFloat(paddingBottom)
      const limit = (cap?.getBoundingClientRect().height ?? Infinity) - padding
      setClipped((content?.getBoundingClientRect().height ?? 0) > limit + 1)
    })
    for (const element of [cap, content]) if (element) observer.observe(element)
    const cancelFill = filled ? undefined : whenIdle(fill)
    return () => {
      observer.disconnect()
      cancelFill?.()
    }
  }

  function expand(after?: () => void) {
    flushSync(() => {
      setOpen(true)
      setFilled(true)
    })
    after?.()
  }

  // A browser that won't scroll the closed box to a focused control.
  function revealFocus(event: FocusEvent<HTMLDivElement>) {
    const target = event.target
    const edge = event.currentTarget.getBoundingClientRect().bottom
    if (open || target.getBoundingClientRect().bottom <= edge) return
    expand(() => target.scrollIntoView({ block: "nearest", behavior: "instant" }))
  }

  // Focus and find-in-page scroll the closed box to what they reach. Open it and move the page
  // by the same amount, so that match stays where the browser put it.
  function revealScrolled(event: UIEvent<HTMLDivElement>) {
    const shift = event.currentTarget.scrollTop
    if (open || shift === 0) return
    expand(() => window.scrollBy({ top: shift, behavior: "instant" }))
  }

  function toggle(event: MouseEvent<HTMLButtonElement>) {
    const button = event.currentTarget
    const box = document.getElementById(id)

    if (!open) {
      const edge = box?.getBoundingClientRect().bottom ?? Infinity
      // A keyboard press (no click count) moves on to the first control that was hidden.
      expand(() => {
        if (event.detail !== 0) return
        const controls = [...(box?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])]
        controls.find((control) => control.getBoundingClientRect().bottom > edge)?.focus()
      })
      return
    }

    flushSync(() => setOpen(false))
    const { top, bottom } = button.getBoundingClientRect()
    const header = Number.parseFloat(getComputedStyle(button).scrollMarginTop) || 0
    if (top < header || bottom > window.innerHeight) {
      button.scrollIntoView({ block: "start", behavior: "instant" })
    }
  }

  return (
    <div ref={watch} className="flex flex-col gap-4">
      <div
        aria-hidden="true"
        className={cn(
          CAP_CLASS,
          className,
          "pointer-events-none invisible fixed top-0 h-[999rem] w-0",
        )}
      />
      <div
        id={id}
        data-open={open}
        onFocus={revealFocus}
        onScroll={revealScrolled}
        className={cn(
          CAP_CLASS,
          className,
          "-m-2 p-2",
          open ? "max-h-none" : "overflow-hidden",
          !open &&
            clipped &&
            "[mask-image:linear-gradient(to_bottom,black_calc(100%-1.5rem),transparent)]",
        )}
      >
        <div>
          <FilledContext value={filled}>{children}</FilledContext>
        </div>
      </div>
      {clipped ? (
        <div className={cn("flex justify-center", open && "sticky bottom-4 z-10")}>
          <Button
            variant="secondary"
            size="lg"
            aria-expanded={open}
            aria-controls={id}
            onPointerEnter={fill}
            onFocus={fill}
            onClick={toggle}
            className="scroll-mt-[calc(var(--header-height)+1rem)] shadow-md"
          >
            {open ? "Show less" : "Show more"}
            {open ? (
              <RiArrowUpSLine aria-hidden="true" data-icon="inline-end" />
            ) : (
              <RiArrowDownSLine aria-hidden="true" data-icon="inline-end" />
            )}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
