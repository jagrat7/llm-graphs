import type { CSSProperties, ReactNode } from "react"

import { useCallback, useState } from "react"

import type { RankedBoard, RankedRow, UsageSourceInfo, UsageSourceName } from "#/server/api"

import { ModelLogo } from "#/ui/components/model-logo"
import { ShowMore, ShowMoreRest } from "#/ui/components/show-more"
import { SourceLogo } from "#/ui/components/source-logo"
import { SeriesChart, Sparkline } from "#/ui/components/usage-chart"
import { seriesLabelColor } from "#/ui/lib/plot-labels"
import {
  changeTitle,
  formatChange,
  formatCount,
  formatDay,
  formatUsage,
  formatWhole,
  valueTitle,
} from "#/ui/lib/usage"
import { USAGE_WINDOW_DAYS } from "#/packages/contracts"
import { cn } from "#/ui/lib/utils"

/** How the page draws a row's model: its maker's colour and logo. */
export type RowLook = { color: string; logoUrl: string | null; vendorLabel: string | null }

/**
 * The columns: rank, maker, name, then the bar, and with a series its sparkline and change. A
 * screen narrower than a tablet stacks the name over the bar and the change over the sparkline.
 */
const GRID_CLASS =
  "grid items-center gap-x-3.5 md:grid-cols-[1.5rem_1.5rem_minmax(0,18rem)_minmax(8rem,1fr)_8.75rem_5.5rem] max-md:grid-cols-[1.25rem_1.5rem_minmax(0,1fr)_4.5rem] max-md:gap-x-2.5"
const FLAT_GRID_CLASS =
  "grid items-center gap-x-3.5 md:grid-cols-[1.5rem_1.5rem_minmax(0,18rem)_minmax(0,1fr)] max-md:grid-cols-[1.25rem_1.5rem_minmax(0,1fr)] max-md:gap-x-2.5"

/**
 * The rows the server sends, enough to fill a tall screen. The rest come in once the browser is
 * idle, under "Show more".
 */
const FIRST_ROWS = 24

/** What the board shows before it can measure the screen, as on the server. */
const FALLBACK_FIT: Fit = { rows: 15, row: null }

/** The fewest rows the closed board shows, however short the screen. */
const MIN_FIT = 5

/** How much of the next row shows under the fade, so the cut reads as more to come. */
const PEEK = 0.4

/**
 * Holds `--fit` rows of `--fit-row` each, the whole ones and the peek, and `--fit-open`, an open
 * row's panel. Before a row is measured, a row is `h-11` on a wide screen and its two lines take
 * 3.625rem on a narrow one, each with a 1px rule. The box's `p-2` adds 1rem.
 */
const CAP_CLASS =
  "max-h-[calc(var(--fit)*var(--fit-row,calc(2.75rem_+_1px))_+_var(--fit-open,0px)_+_1rem)] max-md:max-h-[calc(var(--fit)*var(--fit-row,calc(3.625rem_+_1px))_+_var(--fit-open,0px)_+_1rem)]"

/** Under the board: the box's bottom padding, the gap and the toggle, and room below it. */
const TOGGLE_ROOM_REM = 0.5 + 1 + 2.75 + 1

/**
 * The whole rows that fit above the bottom of the screen: from where the list sits on the page
 * when that leaves room for the fewest, as the first board does, or else from just under the
 * header once the reader scrolls the board up, as a later board would be.
 */
/** The whole rows the closed board shows, and a closed row's measured height in px. */
type Fit = { rows: number; row: number | null }

function rowsThatFit(list: HTMLOListElement): Fit | null {
  const closed = list.querySelector(":scope > li:not(:has([aria-expanded=true]))")
  const row = closed?.getBoundingClientRect().height ?? 0
  if (row <= 0) return null
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
  const below = TOGGLE_ROOM_REM * rem
  const listTop = list.getBoundingClientRect().top
  const onPage = listTop + window.scrollY
  const header = document.querySelector("header")?.getBoundingClientRect().height ?? 0
  const sectionTop = list.closest("section")?.getBoundingClientRect().top ?? listTop
  const scrolledTo = header + listTop - sectionTop
  const fits = (top: number) => Math.floor((window.innerHeight - top - below) / row - PEEK)
  return { rows: Math.max(MIN_FIT, fits(onPage) >= MIN_FIT ? fits(onPage) : fits(scrolledTo)), row }
}

/** Sets `--c`, the colour a row's bar, mark and lines draw in. */
function colorVar(color: string): CSSProperties {
  return Object.fromEntries([["--c", color]])
}

/** `opened` is the open row's panel height when it sits above the cut. */
function fitVar(fit: Fit, opened: number): CSSProperties {
  return Object.fromEntries([
    ["--fit", fit.rows + PEEK],
    ...(fit.row == null ? [] : [["--fit-row", `${fit.row}px`]]),
    ["--fit-open", `${opened}px`],
  ])
}

function rowLabel(row: RankedRow) {
  return row.version == null ? row.name : `${row.name} ${row.version}`
}

/** The facts an open row lists beside its chart. */
function facts(
  board: RankedBoard,
  row: RankedRow,
  sources: ReadonlyMap<UsageSourceName, UsageSourceInfo>,
): Array<ReactNode> {
  if (row.bySource) {
    return board.sources.flatMap((name) => {
      const value = row.bySource?.[name]
      if (value == null) return []
      return [
        <span key={name} className="inline-flex items-center gap-1.5">
          <SourceLogo source={name} className="size-3" />
          {sources.get(name)?.displayName ?? name}
          <strong className="text-foreground text-2xs font-mono font-medium">
            {formatUsage(value, board.unit)}
          </strong>
        </span>,
      ]
    })
  }

  const shown: Array<ReactNode> = []
  if (row.sourceId != null && row.sourceId !== row.name) {
    shown.push(
      <span key="id" className="min-w-0 break-all">
        {row.sourceId}
      </span>,
    )
  }
  if (board.unit === "posts") {
    shown.push(
      <span key="count">
        <strong className="text-foreground text-2xs font-mono font-medium">
          {formatWhole(row.value)}
        </strong>{" "}
        {board.unit}
      </span>,
    )
  }
  if (row.tokens) {
    const recent = row.tokens.slice(board.cadence === "week" ? -1 : -USAGE_WINDOW_DAYS)
    const total = recent.reduce<number>((sum, tokens) => sum + (tokens ?? 0), 0)
    shown.push(
      <span key="tokens">
        {board.cadence === "week" ? "Tokens that week" : `Tokens, last ${USAGE_WINDOW_DAYS} days`}{" "}
        <strong className="text-foreground text-2xs font-mono font-medium">
          {formatCount(total)}
        </strong>
      </span>,
    )
  }
  return shown
}

function Facts({ children }: { children: Array<ReactNode> }) {
  if (children.length === 0) return null
  return (
    <div className="text-muted-foreground text-control mb-1 flex flex-wrap items-center gap-x-3.5 gap-y-1">
      {children}
    </div>
  )
}

function RowChart({ board, row, width }: { board: RankedBoard; row: RankedRow; width: number }) {
  if (row.series == null || width <= 0) return null
  const tokens = row.tokens
  return (
    <SeriesChart
      series={row.series}
      days={board.days}
      label={`${rowLabel(row)}, ${formatDay(board.days[0])} – ${formatDay(board.days.at(-1)!)}`}
      formatValue={(value) => formatUsage(value, board.unit)}
      formatDay={(day) => (board.cadence === "week" ? `Week of ${formatDay(day)}` : formatDay(day))}
      extra={
        tokens ? (index) => (tokens[index] == null ? null : formatCount(tokens[index])) : undefined
      }
      width={width}
    />
  )
}

/**
 * The open row's chart takes the panel's width, measured once it is on screen. The panel reports
 * its height, so the closed board can make room for it.
 */
function OpenDetail({
  board,
  row,
  sources,
  onHeight,
}: {
  board: RankedBoard
  row: RankedRow
  sources: ReadonlyMap<UsageSourceName, UsageSourceInfo>
  onHeight: (height: number) => void
}) {
  const [width, setWidth] = useState(0)

  function measure(panel: HTMLDivElement) {
    const observer = new ResizeObserver(() => setWidth(Math.min(panel.clientWidth, 640)))
    observer.observe(panel)
    return () => observer.disconnect()
  }

  const report = useCallback(
    (detail: HTMLDivElement) => {
      const observer = new ResizeObserver(() => onHeight(detail.getBoundingClientRect().height))
      observer.observe(detail)
      return () => {
        observer.disconnect()
        onHeight(0)
      }
    },
    [onHeight],
  )

  return (
    <div ref={report} className="bg-accent/20 px-2 pt-1.5 pb-3 max-md:px-1 md:ps-[4.6rem]">
      <Facts>{facts(board, row, sources)}</Facts>
      <div ref={measure}>
        <RowChart board={board} row={row} width={width} />
      </div>
    </div>
  )
}

function Change({ row }: { row: RankedRow }) {
  if (row.change == null) return null
  const { text, direction } = formatChange(row.change)
  return (
    <span
      className={cn(
        "flex items-center justify-end gap-1 font-mono text-2xs whitespace-nowrap",
        direction === "up" && "text-success",
        direction === "down" && "text-destructive",
        direction === "new" && "text-muted-foreground",
      )}
    >
      {direction === "up" || direction === "down" ? (
        <svg aria-hidden="true" viewBox="0 0 8 8" className="size-2 fill-current">
          <path d={direction === "up" ? "M4 1 8 7H0Z" : "M4 7 0 1h8Z"} />
        </svg>
      ) : null}
      {text}
    </span>
  )
}

function changeText(row: RankedRow) {
  if (row.change == null) return null
  const { text, direction } = formatChange(row.change)
  if (direction === "new") return "new"
  if (direction === "flat") return "no change"
  return `${direction} ${text}`
}

/** The maker's mark: its logo in its colour, or its initial. */
function MakerMark({ look, name }: { look: RowLook; name: string }) {
  return (
    <span
      aria-hidden="true"
      title={look.vendorLabel ?? undefined}
      className="grid size-6 place-items-center text-xs font-bold max-md:row-span-2"
      style={{ color: seriesLabelColor("var(--c)") }}
    >
      {look.logoUrl ? (
        <ModelLogo logoUrl={look.logoUrl} color="currentColor" className="size-4" />
      ) : (
        (look.vendorLabel ?? name).charAt(0).toUpperCase()
      )}
    </span>
  )
}

/**
 * One usage board as a ranked list: each model's share or count as a bar, and with a series its
 * sparkline and change. A tap or click opens the row's facts and chart under it.
 */
export function UsageBoard({
  board,
  rows,
  looks,
  sources,
  empty,
  place,
}: {
  board: RankedBoard
  /** The rows to show, in rank order: the board's, or the ones the picker and search leave. */
  rows: ReadonlyArray<RankedRow>
  looks: (row: RankedRow) => RowLook
  sources: ReadonlyArray<UsageSourceInfo>
  /** What to say when no row is left. */
  empty: ReactNode
  /** Where the board sits among the open boards, the first at 0. */
  place: number
}) {
  const [open, setOpen] = useState<number | null>(null)
  const [fit, setFit] = useState(FALLBACK_FIT)
  const [panel, setPanel] = useState(0)
  const bySource = new Map(sources.map((source) => [source.name, source]))
  const flat = board.cadence == null
  const grid = flat ? FLAT_GRID_CLASS : GRID_CLASS
  const top = board.rows[0]?.value || 1
  const range =
    board.days.length > 0 ? `${formatDay(board.days[0])} – ${formatDay(board.days.at(-1)!)}` : null

  // Measured as the list mounts, and on a width change, not as a phone's address bar comes and
  // goes. The list remounts when the board takes a new place among the open boards.
  const fitScreen = useCallback((list: HTMLOListElement) => {
    let width = window.innerWidth
    const measure = () => setFit((current) => rowsThatFit(list) ?? current)
    const resize = () => {
      if (window.innerWidth === width) return
      width = window.innerWidth
      measure()
    }
    measure()
    window.addEventListener("resize", resize)
    return () => window.removeEventListener("resize", resize)
  }, [])

  const openAt = rows.findIndex((row) => row.rank === open)
  const opened = openAt >= 0 && openAt <= fit.rows ? panel : 0

  function item(row: RankedRow) {
    const look = looks(row)
    const isOpen = open === row.rank
    const counted = board.sources.filter((name) => row.bySource?.[name] != null)
    const change = changeText(row)
    return (
      <li
        key={`${row.rank}:${row.model}`}
        style={colorVar(look.color)}
        className="border-border/55 group/row border-b"
      >
        <button
          type="button"
          aria-expanded={isOpen}
          aria-label={[
            `${row.rank}. ${rowLabel(row)}`,
            formatUsage(row.value, board.unit),
            change,
            counted.length > 0
              ? `on ${counted.map((name) => bySource.get(name)?.displayName ?? name).join(" and ")}`
              : null,
          ]
            .filter((part) => part != null)
            .join(", ")}
          onClick={() => setOpen(isOpen ? null : row.rank)}
          className={cn(
            grid,
            "pointer-fine:hover:bg-accent/40 aria-expanded:bg-accent/40 h-11 w-full px-2 text-start -outline-offset-2 max-md:h-auto max-md:min-h-14 max-md:gap-y-1 max-md:px-1 max-md:py-2",
          )}
        >
          <span className="text-muted-foreground text-2xs text-end font-mono max-md:row-span-2">
            {row.rank}
          </span>
          <MakerMark look={look} name={row.name} />
          <span className="text-field flex min-w-0 items-center gap-1.5 font-medium">
            <span className="truncate">{row.name}</span>
            {row.version == null ? null : (
              <small className="text-muted-foreground shrink-0 font-mono text-[0.625rem]">
                {row.version}
              </small>
            )}
            {counted.length > 0 ? (
              <span className="text-muted-foreground ms-0.5 flex shrink-0 gap-1.5">
                {counted.map((name) => (
                  <SourceLogo
                    key={name}
                    source={name}
                    monochromeColor="inherit"
                    className="size-2.75"
                  />
                ))}
              </span>
            ) : null}
          </span>
          <span
            className={cn(
              "border-muted-foreground flex min-w-0 items-center gap-2 self-stretch border-s max-md:h-4.5",
              flat ? "max-md:col-start-3" : "max-md:col-start-3 max-md:row-start-2",
            )}
          >
            <i
              className="block h-4 min-w-0.5 shrink-0 rounded-e-sm bg-(--c) max-md:h-2.5"
              style={{ width: `calc((100% - 4.5rem) * ${row.value / top})` }}
            />
            <span className="text-2xs font-mono whitespace-nowrap">
              {formatUsage(row.value, board.unit)}
            </span>
          </span>
          {flat ? null : (
            <>
              {row.series ? (
                <Sparkline
                  series={row.series}
                  className="max-md:col-start-4 max-md:row-start-2 max-md:h-4.5 max-md:w-18"
                />
              ) : (
                <span />
              )}
              <span className="max-md:col-start-4 max-md:row-start-1">
                <Change row={row} />
              </span>
            </>
          )}
        </button>
        {isOpen ? (
          <OpenDetail board={board} row={row} sources={bySource} onHeight={setPanel} />
        ) : null}
      </li>
    )
  }

  return (
    <section
      aria-label={valueTitle(board, (name) => bySource.get(name)?.displayName ?? name)}
      style={fitVar(fit, opened)}
    >
      <div
        className={cn(
          grid,
          "text-muted-foreground text-control border-border border-b px-2 pb-1.5 max-md:flex max-md:justify-between max-md:px-1",
        )}
      >
        <span className="col-start-4 truncate">
          {valueTitle(board, (name) => bySource.get(name)?.displayName ?? name)}
        </span>
        {flat ? null : (
          <>
            <span className="col-start-5 truncate max-md:hidden">{range}</span>
            <span className="col-start-6 truncate text-end">{changeTitle(board)}</span>
          </>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-field py-8 text-center">{empty}</p>
      ) : (
        <ShowMore className={CAP_CLASS}>
          <ol key={place} ref={fitScreen}>
            {rows.slice(0, FIRST_ROWS).map(item)}
            <ShowMoreRest>{rows.slice(FIRST_ROWS).map(item)}</ShowMoreRest>
          </ol>
        </ShowMore>
      )}
    </section>
  )
}
