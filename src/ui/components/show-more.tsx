import { useId, useRef, useState, type FocusEvent, type MouseEvent, type ReactNode } from "react"
import { flushSync } from "react-dom"

import { RiArrowDownSLine, RiArrowUpSLine } from "@remixicon/react"

import { Button } from "#/ui/components/ui/button"
import { cn } from "#/ui/lib/utils"

const FOCUSABLE = "a[href], button:not([disabled]), [tabindex]:not([tabindex='-1'])"

/** Caps its content at a set height with a faded edge and a toggle that opens the rest. Open, the
    toggle rides the bottom of the screen; closing from deep inside brings the toggle up under the
    header, with whatever follows right below it. */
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
  const cap = useRef(0)

  // React 19 runs the returned cleanup instead of calling the ref with null.
  function watch(node: HTMLDivElement) {
    const content = node.firstElementChild
    const observer = new ResizeObserver(() => {
      const height = content?.getBoundingClientRect().height ?? 0
      // Open, the box has no cap to read, so it keeps the one it had when closed.
      if (node.dataset.open !== "true") cap.current = node.clientHeight
      setClipped(height > cap.current + 1)
    })
    observer.observe(node)
    if (content) observer.observe(content)
    return () => observer.disconnect()
  }

  function revealFocus(event: FocusEvent<HTMLDivElement>) {
    const target = event.target
    if (
      open ||
      target.getBoundingClientRect().bottom <= event.currentTarget.getBoundingClientRect().bottom
    )
      return
    flushSync(() => setOpen(true))
    target.scrollIntoView({ block: "nearest", behavior: "instant" })
  }

  function toggle(event: MouseEvent<HTMLButtonElement>) {
    const button = event.currentTarget
    const box = document.getElementById(id)

    if (!open) {
      const edge = box?.getBoundingClientRect().bottom ?? Infinity
      flushSync(() => setOpen(true))
      // A keyboard press (no click count) moves on to the first post that was hidden.
      if (event.detail === 0) {
        const hidden = [...(box?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])]
        hidden.find((control) => control.getBoundingClientRect().bottom > edge)?.focus()
      }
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
    <div className="flex flex-col gap-4">
      <div
        ref={watch}
        id={id}
        data-open={open}
        onFocus={revealFocus}
        className={cn(
          "max-h-[min(44rem,80dvh)]",
          className,
          open ? "max-h-none" : "overflow-clip",
          !open &&
            clipped &&
            "[mask-image:linear-gradient(to_bottom,black_calc(100%-8rem),transparent)]",
        )}
      >
        <div>{children}</div>
      </div>
      {clipped ? (
        <div className={cn("flex justify-center", open && "sticky bottom-4 z-10")}>
          <Button
            variant="secondary"
            size="lg"
            aria-expanded={open}
            aria-controls={id}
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
