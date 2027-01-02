import type { CSSProperties, ReactNode } from "react"

import { useCallback, useState } from "react"

import type { RankedBoard, RankedRow, UsageSourceInfo, UsageSourceName } from "#/server/api"

import { ModelLogo } from "#/ui/components/model-logo"
import { ShowMore, ShowMoreRest } from "#/ui/components/show-more"
import { SourceLogo } from "#/ui/components/source-logo"
import { SeriesChart, Sparkline } from "#/ui/components/usage-chart"
import { seriesLabelColor } from "#/ui/lib/plot-labels"
import {
  boardNote,
  changeTitle,
  fitRows,
  formatChange,
  formatCount,
  formatDay,
  formatUsage,
  formatWhole,
  PEEK,
  valueTitle,
} from "#/ui/lib/usage"
import { USAGE_WINDOW_DAYS } from "#/packages/contracts"
import { cn } from "#/ui/lib/utils"

/** How the page draws a row's model: its maker's colour and logo. */
export type RowLook = { color: string; logoUrl: string | null; vendorLabel: string | null }

/**
 * The columns: rank, maker, name, then the bar, and with a series its sparkline and change. A
 * screen narrower than a tablet stacks the name over the bar and the change over the sparkline.
 * On a phone the name also takes the part of the sparkline's width that the change leaves.
 */
const GRID_CLASS =
  "grid items-center gap-x-3.5 md:grid-cols-[1.5rem_1.5rem_minmax(0,18rem)_minmax(8rem,1fr)_8.75rem_5.5rem] max-md:grid-cols-[1.25rem_1.5rem_minmax(0,1fr)_4.5rem] max-md:gap-x-2.5 max-sm:grid-cols-[1.25rem_1.5rem_minmax(0,1fr)_0.875rem_3rem]"
const FLAT_GRID_CLASS =
  "grid items-center gap-x-3.5 md:grid-cols-[1.5rem_1.5rem_minmax(0,18rem)_minmax(0,1fr)] max-md:grid-cols-[1.25rem_1.5rem_minmax(0,1fr)] max-md:gap-x-2.5"

/**
 * The rows the server sends, enough to fill a tall screen. The rest come in once the browser is
 * idle, under "Show more".
 */
const FIRST_ROWS = 24

/** What the board shows before it can measure the screen, as on the server. */
const FALLBACK_FIT: Fit = { rows: 15, height: null }

/** The fewest rows the closed board shows, on any screen that can hold them and the toggle. */
const MIN_FIT = 5
/** The fewest rows it shows however short the screen. */
const MIN_ROWS = 3

/**
 * Holds `--fit-height`, the whole rows and the peek, and `--fit-open`, an open row's panel. Before
 * the rows are measured it holds `--fit` of them: a row is `h-11` on a wide screen and its two
 * lines take 3.625rem on a narrow one, each with a 1px rule. The box's `p-2` adds 1rem.
 */
const CAP_CLASS =
  "max-h-[calc(var(--fit-height,var(--fit)*(2.75rem_+_1px))_+_var(--fit-open,0px)_+_1rem)] max-md:max-h-[calc(var(--fit-height,var(--fit)*(3.625rem_+_1px))_+_var(--fit-open,0px)_+_1rem)]"

/** Room below the toggle, given up when that is what the fewest rows need. */
const MARGIN_REM = 1.5

/** Under the rows: the gap and the toggle, and room below it. */
const TOGGLE_ROOM_REM = 1 + 2.75 + MARGIN_REM

/** The whole rows the closed board shows, and their height with the peek, in px once measured. */
type Fit = { rows: number; height: number | null }

/**
 * The heights the rows may fill above the bottom of the screen: from where the list sits on the
 * page, and from just under the header, where the reader can scroll the board to. Both leave
 * `margin` below the toggle.
 */
type Room = { onPage: number; scrolledTo: number; margin: number }

function roomFor(list: HTMLOListElement): Room {
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
  const bottom = window.innerHeight - TOGGLE_ROOM_REM * rem
  const listTop = list.getBoundingClientRect().top
  const header = document.querySelector("header")?.getBoundingClientRect().height ?? 0
  const sectionTop = list.closest("section")?.getBoundingClientRect().top ?? listTop
  return {
    onPage: bottom - (listTop + window.scrollY),
    scrolledTo: bottom - (header + listTop - sectionTop),
    margin: MARGIN_REM * rem,
  }
}

/**
 * The rows that fit where the list sits when enough of them do, as on the first board, or else the
 * ones that fit once the board is scrolled up, as a later board would be.
 */
function rowsThatFit(list: HTMLOListElement, room: Room): Fit | null {
  // Each row as it is closed: without its open panel, the button's sibling.
  const heights = [...list.children].map(
    (row) =>
      row.getBoundingClientRect().height - (row.children[1]?.getBoundingClientRect().height ?? 0),
  )
  if (heights.length === 0 || heights.some((height) => height <= 0)) return null
  const onPage = fitRows(heights, room.onPage)
  if (onPage.rows >= MIN_FIT) return onPage
  const holdsFewest = fitRows(heights, room.scrolledTo + room.margin).rows >= MIN_FIT
  return fitRows(heights, room.scrolledTo, holdsFewest ? MIN_FIT : MIN_ROWS)
}

/** Sets `--c`, the colour a row's bar, mark and lines draw in. */
function colorVar(color: string): CSSProperties {
  return Object.fromEntries([["--c", color]])
}

/** `opened` is the open row's panel height when it sits above the cut. */
function fitVar(fit: Fit, opened: number): CSSProperties {
  return Object.fromEntries([
    ["--fit", fit.rows + PEEK],
    ...(fit.height == null ? [] : [["--fit-height", `${fit.height}px`]]),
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
        "flex items-center justify-end gap-1 font-mono text-2xs whitespace-nowrap max-sm:leading-[inherit]",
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
      className="grid size-6 place-items-center text-xs font-bold max-md:row-span-2 max-sm:col-start-2 max-sm:row-start-1 max-sm:self-start"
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
  const note = boardNote(board)
  const credit = board.source === "all" ? undefined : bySource.get(board.source)
  const flat = board.cadence == null
  const grid = flat ? FLAT_GRID_CLASS : GRID_CLASS
  const top = board.rows[0]?.value || 1
  const range =
    board.days.length > 0 ? `${formatDay(board.days[0])} – ${formatDay(board.days.at(-1)!)}` : null

  // The room is measured as the list mounts, and on a width change, not as a phone's address bar
  // comes and goes. The rows are measured again whenever they change height, as names wrap in a
  // new font or a search leaves other rows. The list remounts when the board takes a new place
  // among the open boards.
  const fitScreen = useCallback((list: HTMLOListElement) => {
    let width = window.innerWidth
    let room = roomFor(list)
    const measure = () => {
      const next = rowsThatFit(list, room)
      if (next == null) return
      setFit((current) =>
        current.rows === next.rows && current.height === next.height ? current : next,
      )
    }
    const resize = () => {
      if (window.innerWidth === width) return
      width = window.innerWidth
      room = roomFor(list)
      measure()
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(list)
    window.addEventListener("resize", resize)
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", resize)
    }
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
          <span className="text-muted-foreground text-2xs text-end font-mono max-md:row-span-2 max-sm:col-start-1 max-sm:row-start-1 max-sm:self-start max-sm:leading-6">
            {row.rank}
          </span>
          <MakerMark look={look} name={row.name} />
          {/* A phone wraps the name and version as one text. The sources are in the open row. */}
          <span
            className={cn(
              "text-field flex min-w-0 items-center gap-1.5 font-medium max-sm:col-start-3 max-sm:row-start-1 max-sm:block max-sm:text-pretty max-sm:wrap-break-word",
              flat ? null : "max-sm:col-span-2",
            )}
          >
            <span className="sm:truncate">{row.name}</span>{" "}
            {row.version == null ? null : (
              <small className="text-muted-foreground max-sm:text-2xs shrink-0 font-mono text-[0.625rem]">
                {row.version}
              </small>
            )}
            {counted.length > 0 ? (
              <span className="text-muted-foreground ms-0.5 flex shrink-0 gap-1.5 max-sm:hidden">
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
                  className="max-md:col-start-4 max-md:row-start-2 max-md:h-4.5 max-md:w-18 max-sm:col-span-2"
                />
              ) : (
                <span />
              )}
              <span className="max-md:col-start-4 max-md:row-start-1 max-sm:col-start-5 max-sm:self-start max-sm:leading-6">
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
      data-usage-unit={board.unit}
      style={fitVar(fit, opened)}
    >
      {note && credit?.attribution ? (
        <div className="text-muted-foreground text-control mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-2 max-md:px-1 max-sm:text-xs">
          <span>{note.average}</span>
          <a className="underline underline-offset-2" href={credit.href}>
            {credit.attribution}
          </a>
          <span className="w-full">{note.counts}</span>
        </div>
      ) : null}
      <div
        className={cn(
          grid,
          "text-muted-foreground text-control border-border border-b px-2 pb-1.5 max-md:flex max-md:justify-between max-md:px-1 items-end max-sm:gap-x-4 max-sm:text-xs",
        )}
      >
        <span className="col-start-4 text-pretty">
          {valueTitle(board, (name) => bySource.get(name)?.displayName ?? name)}
        </span>
        {flat ? null : (
          <>
            <span className="col-start-5 truncate max-md:hidden">{range}</span>
            <span className="col-start-6 text-end text-pretty max-md:shrink-0">
              {changeTitle(board)}
            </span>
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
