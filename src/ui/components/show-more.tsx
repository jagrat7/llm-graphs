import { useId, useState, type FocusEvent, type MouseEvent, type ReactNode } from "react"
import { flushSync } from "react-dom"

import { RiArrowDownSLine, RiArrowUpSLine } from "@remixicon/react"

import { Button } from "#/ui/components/ui/button"
import { cn } from "#/ui/lib/utils"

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

  // React 19 runs the returned cleanup instead of calling the ref with null.
  function watch(node: HTMLDivElement) {
    const observer = new ResizeObserver(() => {
      if (node.dataset.open !== "true") setClipped(node.scrollHeight > node.clientHeight + 1)
    })
    observer.observe(node)
    if (node.firstElementChild) observer.observe(node.firstElementChild)
    return () => observer.disconnect()
  }

  function revealFocus(event: FocusEvent<HTMLDivElement>) {
    const clip = event.currentTarget.getBoundingClientRect()
    if (!open && event.target.getBoundingClientRect().bottom > clip.bottom) {
      event.currentTarget.scrollTop = 0
      setOpen(true)
    }
  }

  function toggle(event: MouseEvent<HTMLButtonElement>) {
    if (!open) return setOpen(true)
    const button = event.currentTarget
    flushSync(() => setOpen(false))
    const { top, bottom } = button.getBoundingClientRect()
    if (top < 0 || bottom > window.innerHeight) {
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
          open ? "max-h-none" : "overflow-hidden",
          !open &&
            clipped &&
            "[mask-image:linear-gradient(to_bottom,black_calc(100%-8rem),transparent)]",
        )}
      >
        <div>{children}</div>
      </div>
      {open || clipped ? (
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
