import type { RemixiconComponentType } from "@remixicon/react"

import {
  RiArrowLeftSLine,
  RiArrowRightSLine,
  RiChatVoiceLine,
  RiCloseLine,
  RiPuzzleLine,
  RiQuillPenLine,
  RiCodeSSlashLine,
  RiImageLine,
  RiRobot2Line,
  RiSpeechToTextLine,
  RiSpeedUpLine,
  RiTextToSpeechLine,
  RiVideoLine,
} from "@remixicon/react"
import { Link } from "@tanstack/react-router"
import { useEffect, useRef, useState } from "react"

import type { CategoryKey } from "#/ui/lib/category-graphs"

import { buttonVariants } from "#/ui/components/ui/button"
import { CATEGORY_GRAPHS, categoryGraphSearch, UPCOMING_CATEGORIES } from "#/ui/lib/category-graphs"
import { useProvidersInfo } from "#/ui/lib/use-providers-info"
import { cn } from "#/ui/lib/utils"

/**
 * A chip the height of the controls below it. Its focus ring sits inside the box, so the
 * rings of neighbouring chips never overlap across the narrow gap between them.
 */
const TAB_CLASS =
  "text-control h-control-lg inline-flex shrink-0 items-center gap-1.5 rounded-md px-2.5 font-medium whitespace-nowrap -outline-offset-2"

/** A mark per subject, so the row can be scanned by shape before its words are read. */
const ICONS: Record<CategoryKey, RemixiconComponentType> = {
  coding: RiCodeSSlashLine,
  agents: RiRobot2Line,
  reasoning: RiPuzzleLine,
  chat: RiQuillPenLine,
  speed: RiSpeedUpLine,
  image: RiImageLine,
  video: RiVideoLine,
  "text-to-speech": RiTextToSpeechLine,
  "speech-to-speech": RiChatVoiceLine,
  "speech-to-text": RiSpeechToTextLine,
}

export function CategoryIcon({
  category,
  className,
}: {
  category: CategoryKey
  className?: string
}) {
  const Icon = ICONS[category]

  return <Icon aria-hidden="true" className={cn("size-3.5 shrink-0", className)} />
}

function ChipContent({ category, label }: { category: CategoryKey; label: string }) {
  return (
    <>
      <CategoryIcon category={category} />
      {label}
    </>
  )
}

/**
 * The quick way to a chart: one chip per subject, each opening that subject's graph on its
 * preferred benchmark. The chip stays filled while the reader adjusts the chart within the
 * subject. A centred row of chips over the controls, so it reads as one more instrument for
 * the chart rather than a second bar of site navigation under the header.
 */
export function CategoryTabs({
  active,
  unavailable = [],
  target = "graph",
  only,
  className,
}: {
  /** The `CATEGORY_GRAPHS` key the chart on screen belongs to, if any. */
  active: CategoryKey | null
  /** Keys whose graph has nothing to draw right now, as when a benchmark is unreachable. */
  unavailable?: ReadonlyArray<CategoryKey>
  /** Where a chip leads: that subject's graph, or its examples or usage, where the open chip clears. */
  target?: "graph" | "examples" | "usage"
  /** Shows only these subjects, and none of the upcoming ones. */
  only?: ReadonlyArray<CategoryKey>
  className?: string
}) {
  const info = useProvidersInfo()
  const row = useRef<HTMLElement>(null)
  const [hidden, setHidden] = useState({ before: false, after: false })

  function measure(nav: HTMLElement) {
    const before = nav.scrollLeft > 1
    const after = nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 1
    setHidden((previous) =>
      previous.before === before && previous.after === after ? previous : { before, after },
    )
  }

  // React 19 runs the returned cleanup instead of calling the ref with null.
  function watch(nav: HTMLElement) {
    row.current = nav
    const observer = new ResizeObserver(() => measure(nav))
    observer.observe(nav)
    for (const chip of nav.children) observer.observe(chip)
    return () => {
      observer.disconnect()
      row.current = null
    }
  }

  function page(direction: 1 | -1) {
    const nav = row.current
    nav?.scrollBy({ left: direction * nav.clientWidth * 0.8, behavior: "smooth" })
  }

  // A chip chosen past the row's edge, or opened from a link, is scrolled into view, without
  // moving the page the way scrollIntoView would.
  useEffect(() => {
    const nav = row.current
    const chip = nav?.querySelector<HTMLElement>("[aria-current=page]")
    if (nav == null || chip == null) return
    const start = chip.offsetLeft
    const end = start + chip.offsetWidth
    if (start >= nav.scrollLeft && end <= nav.scrollLeft + nav.clientWidth) return
    nav.scrollLeft = start - (nav.clientWidth - chip.offsetWidth) / 2
  }, [active])

  return (
    // Only as wide as its chips, so it centres while they fit. Once they don't, the row keeps
    // one line and scrolls sideways from its first chip, as centring would cut that one off.
    <div className={cn("relative mx-auto mb-5 w-fit max-w-full shrink-0 max-sm:mb-3", className)}>
      <nav
        ref={watch}
        onScroll={(event) => measure(event.currentTarget)}
        aria-label={
          target === "graph"
            ? "Graphs by category"
            : target === "usage"
              ? "Usage by category"
              : "Examples by category"
        }
        className="no-scrollbar flex justify-center-safe gap-1 overflow-x-auto overscroll-x-contain"
      >
        {CATEGORY_GRAPHS.filter((graph) => only == null || only.includes(graph.key)).map(
          (graph) => {
            const search = categoryGraphSearch(graph, info)
            const content = <ChipContent category={graph.key} label={graph.label} />

            if ((target === "graph" && search == null) || unavailable.includes(graph.key)) {
              return (
                <span
                  key={graph.key}
                  aria-disabled="true"
                  title="No results right now"
                  className={cn(TAB_CLASS, "text-muted-foreground/60")}
                >
                  {content}
                </span>
              )
            }

            const chipClass = cn(
              TAB_CLASS,
              "text-muted-foreground hover:text-foreground transition-colors",
              "aria-[current=page]:bg-foreground/10 aria-[current=page]:text-foreground",
            )

            const closeMark =
              graph.key === active ? (
                <RiCloseLine aria-hidden="true" className="-me-1 size-3.5 opacity-60" />
              ) : null

            if (target === "usage") {
              return (
                <Link
                  key={graph.key}
                  to="/usage"
                  search={(previous) => ({
                    ...previous,
                    category: graph.key === active ? undefined : graph.key,
                  })}
                  resetScroll={false}
                  aria-current={graph.key === active ? "page" : undefined}
                  className={chipClass}
                >
                  {content}
                  {closeMark}
                </Link>
              )
            }

            if (target === "examples" || search == null) {
              return (
                <Link
                  key={graph.key}
                  to="/examples"
                  search={(previous) => ({
                    ...previous,
                    category: graph.key === active ? undefined : graph.key,
                  })}
                  resetScroll={false}
                  aria-current={graph.key === active ? "page" : undefined}
                  className={chipClass}
                >
                  {content}
                  {/* The open chip filters the page, and a click on it lifts the filter. */}
                  {closeMark}
                </Link>
              )
            }

            return (
              <Link
                key={graph.key}
                to="/"
                data-category={graph.key}
                // The subject's own models, not the last chart's: a pinned list is dropped, so the
                // reader's saved picks apply, or the benchmark's defaults when none has results.
                // The last chart's view and log axes go too, so the subject opens as the reader
                // left it.
                search={(previous) => ({
                  ...previous,
                  ...search,
                  z: undefined,
                  zSource: undefined,
                  models: undefined,
                  view: undefined,
                  log: undefined,
                  linear: undefined,
                })}
                state={{ graphShortcut: true }}
                resetScroll={false}
                // The router marks a link "page" itself when the URL matches it exactly; this keeps
                // the same mark once the reader has adjusted the chart within the subject.
                aria-current={graph.key === active ? "page" : undefined}
                className={chipClass}
              >
                {content}
              </Link>
            )
          },
        )}
        {(only == null ? UPCOMING_CATEGORIES : []).map(({ key, label }) => (
          <span
            key={key}
            aria-disabled="true"
            className={cn(TAB_CLASS, "text-muted-foreground/60")}
          >
            <ChipContent category={key} label={label} />
            <span className="border-border text-2xs rounded-sm border border-dashed px-1">
              soon
            </span>
          </span>
        ))}
      </nav>
      {hidden.before && <PageButton direction={-1} onPage={page} />}
      {hidden.after && <PageButton direction={1} onPage={page} />}
    </div>
  )
}

/**
 * Pages the row toward the chips past its edge, over a fade so the cut chip reads as more to
 * come. Keyboard focus already scrolls the row to each chip, so the button stays out of the tab
 * order.
 */
function PageButton({
  direction,
  onPage,
}: {
  direction: 1 | -1
  onPage: (direction: 1 | -1) => void
}) {
  const Icon = direction === 1 ? RiArrowRightSLine : RiArrowLeftSLine

  return (
    <div
      className={cn(
        "from-background pointer-events-none absolute inset-y-0 flex items-center from-60% to-transparent",
        direction === 1 ? "right-0 bg-linear-to-l pl-6" : "left-0 bg-linear-to-r pr-6",
      )}
    >
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        onClick={() => onPage(direction)}
        className={cn(
          buttonVariants({ variant: "ghost", size: "icon-lg" }),
          "text-muted-foreground pointer-events-auto",
        )}
      >
        <Icon />
      </button>
    </div>
  )
}
