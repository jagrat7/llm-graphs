import { RiCloseLine } from "@remixicon/react"
import { createContext } from "react"

import type { ReactNode } from "react"

import { Button } from "#/ui/components/ui/button"
import { Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger } from "#/ui/components/ui/sheet"

/**
 * Where the open sheet wants the drawn chart's own controls, its log and Pareto switches; null
 * while it is shut. The chart knows which of them it offers and draws them in here itself, so the
 * sheet never works that out again.
 */
export const ChartControlsSlot = createContext<HTMLElement | null>(null)

/**
 * A phone's axis pickers: a button at the end of the toolbar's row that opens them over the foot
 * of the page, with the chart redrawing above. It belongs to the page rather than the chart, so a
 * change that swaps the chart for a skeleton or an empty state doesn't shut it.
 */
export function AxesSheet({
  disabled = false,
  onControlsSlot,
  children,
}: {
  disabled?: boolean
  onControlsSlot: (slot: HTMLElement | null) => void
  children: ReactNode
}) {
  return (
    <Sheet>
      <SheetTrigger
        disabled={disabled}
        render={
          <Button variant="outline" size="lg" className="col-start-2 row-start-2 sm:hidden" />
        }
      >
        Axes
      </SheetTrigger>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        // Each pick redraws the chart behind it, so nothing dims or blurs the plot.
        overlayClassName="bg-transparent supports-backdrop-filter:backdrop-blur-none"
        className="max-h-[85svh] overflow-y-auto overscroll-contain px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]"
      >
        <div className="mb-1 flex items-center justify-between">
          <SheetTitle className="text-title">Axes</SheetTitle>
          <SheetClose
            aria-label="Close"
            render={
              <Button variant="ghost" size="icon-lg" className="text-muted-foreground -me-2.5" />
            }
          >
            <RiCloseLine aria-hidden="true" />
          </SheetClose>
        </div>
        {children}
        <div
          ref={onControlsSlot}
          data-slot="axes-sheet-controls"
          // Holds its line when the view has no switches, so the pickers stay put under the finger.
          className="*:h-control-lg min-h-control-lg box-content flex flex-wrap items-center gap-2 pt-2"
        />
      </SheetContent>
    </Sheet>
  )
}
