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
import { Link, useNavigate } from "@tanstack/react-router"
import { useEffect, useRef, useState, type MouseEvent } from "react"

import type { CategoryKey } from "#/ui/lib/category-graphs"

import { SHIFT_HINT_DISMISSED_STORAGE_KEY } from "#/packages/contracts"
import { buttonVariants } from "#/ui/components/ui/button"
import {
  CATEGORY_GRAPHS,
  categoryGraphSearch,
  toggleCategory,
  UPCOMING_CATEGORIES,
} from "#/ui/lib/category-graphs"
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
      <CategoryIcon category={category} className="max-sm:hidden" />
      {label}
    </>
  )
}

/**
 * A run of plain picks this long, each this close to the last, reads as a reader trying to open
 * several chips.
 */
const QUICK_PICKS = 3
const QUICK_PICKS_MS = 1500
const HINT_MS = 4000

function hintDismissed() {
  try {
    return window.localStorage.getItem(SHIFT_HINT_DISMISSED_STORAGE_KEY) != null
  } catch {
    return false
  }
}

function dismissHintForGood() {
  try {
    window.localStorage.setItem(SHIFT_HINT_DISMISSED_STORAGE_KEY, "1")
  } catch {
    // Private browsing denies writes; the hint still closes for this visit.
  }
}

/** The chips a search lists on Examples and Usage, which show every subject with none. */
function listed(next: ReadonlyArray<CategoryKey>) {
  return next.length > 0 ? [...next] : undefined
}

/**
 * The quick way to a chart: one chip per subject, each opening that subject's graph on its
 * preferred benchmark. A plain click opens a chip alone, Shift-click adds it to the open ones,
 * and a click on an open chip closes it. On the Graphs page the chart is the last chip's, and
 * the Y axis offers every open chip's benchmarks. A centred row of chips over the controls, so
 * it reads as one more instrument for the chart rather than a second bar of site navigation
 * under the header.
 */
export function CategoryTabs({
  open,
  current = open.at(-1) ?? null,
  unavailable = [],
  target = "graph",
  only,
  className,
}: {
  /** The open chips in the order they were picked. */
  open: ReadonlyArray<CategoryKey>
  /**
   * The chip whose chart is on screen, open or not: by default the last open one. On the Graphs
   * page it is the chart's own, or null for a chart no chip describes.
   */
  current?: CategoryKey | null
  /** Keys whose graph has nothing to draw right now, as when a benchmark is unreachable. */
  unavailable?: ReadonlyArray<CategoryKey>
  /** Where a chip leads: that subject's graph, or its examples or usage. */
  target?: "graph" | "examples" | "usage"
  /** Shows only these subjects, and none of the upcoming ones. */
  only?: ReadonlyArray<CategoryKey>
  className?: string
}) {
  const info = useProvidersInfo()
  const navigate = useNavigate()
  const row = useRef<HTMLElement>(null)
  const [hidden, setHidden] = useState({ before: false, after: false })
  const [hint, setHint] = useState(false)
  const lastPick = useRef<number | null>(null)
  const quickPicks = useRef(0)
  const touched = useRef(false)
  const dismissed = useRef(false)
  const hintTimer = useRef<ReturnType<typeof setTimeout>>(undefined)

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
      // The hint's timer outlives this: the ref is new each render, so its cleanup runs then too.
      observer.disconnect()
      row.current = null
    }
  }

  function page(direction: 1 | -1) {
    const nav = row.current
    nav?.scrollBy({ left: direction * nav.clientWidth * 0.8, behavior: "smooth" })
  }

  function showHint() {
    clearTimeout(hintTimer.current)
    setHint(true)
    hintTimer.current = setTimeout(() => setHint(false), HINT_MS)
  }

  function closeHint() {
    dismissed.current = true
    dismissHintForGood()
    clearTimeout(hintTimer.current)
    setHint(false)
  }

  /**
   * Shift-click adds the chip to the open ones; the router leaves a modified click to the
   * browser, so it is navigated here. A quick run of plain picks, each replacing the last,
   * earns the hint, except on touch, which has no Shift, or once the reader has closed it. The
   * press before the click says it was a touch, as Safari's click doesn't.
   */
  function pick(event: MouseEvent<HTMLAnchorElement>, isOpen: boolean, add: () => void) {
    if (event.shiftKey) {
      event.preventDefault()
      lastPick.current = null
      quickPicks.current = 0
      clearTimeout(hintTimer.current)
      setHint(false)
      add()
      return
    }
    if (isOpen) return
    const previous = lastPick.current
    lastPick.current = event.timeStamp
    const quick = previous != null && event.timeStamp - previous < QUICK_PICKS_MS
    quickPicks.current = quick ? quickPicks.current + 1 : 1
    if (touched.current || quickPicks.current < QUICK_PICKS || dismissed.current) return
    dismissed.current = hintDismissed()
    if (!dismissed.current) showHint()
  }

  // A chip chosen past the row's edge or under its fade, or opened from a link, is scrolled into
  // view, without moving the page the way scrollIntoView would.
  useEffect(() => {
    const nav = row.current
    const chip = nav?.querySelector<HTMLElement>("[data-current]")
    if (nav == null || chip == null) return
    const start = chip.offsetLeft
    const end = start + chip.offsetWidth
    // A phone's fade is the row's scroll padding; the row's own ends have none.
    const fade = Number.parseFloat(getComputedStyle(nav).scrollPaddingLeft) || 0
    const before = nav.scrollLeft + Math.min(fade, start)
    const after = nav.scrollLeft + nav.clientWidth - Math.min(fade, nav.scrollWidth - end)
    if (start >= before && end <= after) return
    nav.scrollLeft = start - (nav.clientWidth - chip.offsetWidth) / 2
  }, [current])

  /**
   * The Graphs page's search once `next` is open. The chart moves to the last chip's graph
   * unless that one is already on screen; closing every chip keeps the chart and opens none.
   */
  function graphSearch<Search extends object>(previous: Search, next: ReadonlyArray<CategoryKey>) {
    const shown = next.at(-1)
    const category = next.length === 1 ? undefined : [...next]
    const graph = CATEGORY_GRAPHS.find((each) => each.key === shown)
    const search = graph == null || shown === current ? null : categoryGraphSearch(graph, info)
    if (search == null) return { ...previous, category }

    // The subject's own models, not the last chart's: a pinned list is dropped, so the reader's
    // saved picks apply, or the benchmark's defaults when none has results. The last chart's
    // view and log axes go too, so the subject opens as the reader left it.
    return {
      ...previous,
      ...search,
      z: undefined,
      zSource: undefined,
      models: undefined,
      view: undefined,
      log: undefined,
      linear: undefined,
      category,
    }
  }

  const movesChart = (next: ReadonlyArray<CategoryKey>) =>
    next.length > 0 && next.at(-1) !== current

  return (
    // Only as wide as its chips, so it centres while they fit. Once they don't, the row keeps
    // one line and scrolls sideways from its first chip, as centring would cut that one off.
    <div className={cn("relative mx-auto mb-5 w-fit max-w-full shrink-0 max-sm:mb-3", className)}>
      <nav
        ref={watch}
        onScroll={(event) => measure(event.currentTarget)}
        onPointerDownCapture={(event) => {
          touched.current = event.pointerType === "touch"
        }}
        aria-label={
          target === "graph"
            ? "Graphs by category"
            : target === "usage"
              ? "Usage by category"
              : "Examples by category"
        }
        className="no-scrollbar flex justify-center-safe gap-1 overflow-x-auto overscroll-x-contain max-sm:scroll-px-8"
      >
        {CATEGORY_GRAPHS.filter((graph) => only == null || only.includes(graph.key)).map(
          (graph) => {
            const search = categoryGraphSearch(graph, info)
            const content = <ChipContent category={graph.key} label={graph.label} />
            const isOpen = open.includes(graph.key)

            // An open chip stays live whatever its data, so it can always be closed.
            if (
              !isOpen &&
              ((target === "graph" && search == null) || unavailable.includes(graph.key))
            ) {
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

            const isCurrent = graph.key === current
            const alone = toggleCategory(open, graph.key, false)
            const added = toggleCategory(open, graph.key, true)
            const chip = {
              "data-category": graph.key,
              "data-benchmarks": graph.category,
              "data-open": isOpen ? "" : undefined,
              "data-current": isCurrent ? "" : undefined,
              // On the Graphs page the chart is the last chip's; elsewhere every open chip
              // filters the page alike.
              "aria-current": isOpen
                ? target === "graph" && isCurrent
                  ? ("page" as const)
                  : true
                : undefined,
              // The chip says itself which chip is open; a link the URL matches only in part
              // would otherwise read as the page.
              activeOptions: { exact: true },
              resetScroll: false,
              className: cn(
                TAB_CLASS,
                "text-muted-foreground hover:text-foreground transition-colors",
                "data-open:bg-foreground/10 data-open:text-foreground",
                // An open chip whose chart is off screen sits back from the one on it.
                target === "graph" && isOpen && !isCurrent && "data-open:bg-foreground/5",
              ),
            }
            const marks = (
              <>
                {content}
                {/* A click on an open chip closes it. */}
                {isOpen ? (
                  <RiCloseLine
                    aria-hidden="true"
                    className="-me-1 size-3.5 opacity-60 max-sm:hidden"
                  />
                ) : null}
              </>
            )

            if (target === "graph") {
              return (
                <Link
                  key={graph.key}
                  {...chip}
                  from="/"
                  to="/"
                  search={(previous) => graphSearch(previous, alone)}
                  state={{ graphShortcut: movesChart(alone) }}
                  onClick={(event) =>
                    pick(event, isOpen, () => {
                      void navigate({
                        from: "/",
                        to: "/",
                        search: (previous) => graphSearch(previous, added),
                        state: { graphShortcut: movesChart(added) },
                        resetScroll: false,
                      })
                    })
                  }
                >
                  {marks}
                </Link>
              )
            }

            const to = target === "usage" ? "/usage" : "/examples"

            return (
              <Link
                key={graph.key}
                {...chip}
                to={to}
                search={(previous) => ({ ...previous, category: listed(alone) })}
                onClick={(event) =>
                  pick(event, isOpen, () => {
                    void navigate({
                      to,
                      search: (previous) => ({ ...previous, category: listed(added) }),
                      resetScroll: false,
                    })
                  })
                }
              >
                {marks}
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
      <div
        role="status"
        className="pointer-events-none absolute top-full left-1/2 z-20 mt-1 -translate-x-1/2 pointer-coarse:hidden"
      >
        {hint ? (
          <p className="bg-popover text-popover-foreground ring-foreground/10 text-control animate-in fade-in-0 slide-in-from-top-1 pointer-events-auto flex items-center gap-1.5 rounded-md py-1 pr-1 pl-2.5 whitespace-nowrap shadow-md ring-1 duration-200 motion-reduce:animate-none">
            <kbd className="bg-muted text-2xs rounded-sm border px-1.5 py-0.5 font-sans font-medium">
              Shift
            </kbd>
            + click to pick more
            <button
              type="button"
              aria-label="Don't show this again"
              onClick={closeHint}
              className={cn(
                buttonVariants({ variant: "ghost", size: "icon-xs" }),
                "text-muted-foreground",
              )}
            >
              <RiCloseLine />
            </button>
          </p>
        ) : null}
      </div>
    </div>
  )
}

/**
 * Pages the row toward the chips past its edge, over a fade so the cut chip reads as more to
 * come. A phone swipes the row, so it keeps just the fade. Keyboard focus already scrolls the row
 * to each chip, so the button stays out of the tab order.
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
        "from-background pointer-events-none absolute inset-y-0 flex items-center from-60% to-transparent max-sm:from-0%",
        direction === 1
          ? "right-0 bg-linear-to-l pl-6 max-sm:pl-8"
          : "left-0 bg-linear-to-r pr-6 max-sm:pr-8",
      )}
    >
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        onClick={() => onPage(direction)}
        className={cn(
          buttonVariants({ variant: "ghost", size: "icon-lg" }),
          "text-muted-foreground pointer-events-auto max-sm:hidden",
        )}
      >
        <Icon />
      </button>
    </div>
  )
}
