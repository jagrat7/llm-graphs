import { useState, type PointerEvent } from "react"

import { cn } from "#/ui/lib/utils"

type Series = ReadonlyArray<number | null>
type Point = [number, number] | null

/** One path through the points, lifting the pen over days with no data. */
function linePath(points: ReadonlyArray<Point>) {
  let path = ""
  let drawing = false
  for (const point of points) {
    if (point == null) {
      drawing = false
      continue
    }
    path += `${drawing ? "L" : "M"}${point[0].toFixed(1)} ${point[1].toFixed(1)}`
    drawing = true
  }
  return path
}

/** The area under each unbroken run of points, down to the baseline. */
function areaPath(points: ReadonlyArray<Point>, baseline: number) {
  const runs: Array<Array<[number, number]>> = [[]]
  for (const point of points) {
    if (point == null) runs.push([])
    else runs.at(-1)!.push(point)
  }
  return runs
    .filter((run) => run.length > 0)
    .map(
      (run) =>
        `${linePath(run)}L${run.at(-1)![0].toFixed(1)} ${baseline}L${run[0][0].toFixed(1)} ${baseline}Z`,
    )
    .join("")
}

function maxOf(series: Series) {
  return Math.max(0, ...series.flatMap((value) => value ?? []))
}

const SPARK_WIDTH = 140
const SPARK_HEIGHT = 28

/**
 * A row's series in its own colour, on its own scale from zero: the shape of the trend, not its
 * size, which the bar beside it gives. Days with no data are gaps.
 */
export function Sparkline({ series, className }: { series: Series; className?: string }) {
  const max = maxOf(series) || 1
  const step = (SPARK_WIDTH - 2) / Math.max(1, series.length - 1)
  const points = series.map(
    (value, index): Point =>
      value == null
        ? null
        : [1 + index * step, SPARK_HEIGHT - 1 - (value / max) * (SPARK_HEIGHT - 4)],
  )

  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}`}
      preserveAspectRatio="none"
      className={cn("h-7 w-35 overflow-visible", className)}
    >
      <path d={areaPath(points, SPARK_HEIGHT)} className="fill-(--c) opacity-12" />
      <path
        d={linePath(points)}
        vectorEffect="non-scaling-stroke"
        className="fill-none stroke-(--c) stroke-[1.5]"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  )
}

/** The top of the scale: the series' peak rounded up to a step a reader can halve. */
function niceCeiling(max: number) {
  if (max <= 0) return 1
  const step = 10 ** Math.floor(Math.log10(max))
  return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((k) => k * step).find((top) => top >= max)!
}

const PAD = { left: 44, right: 10, top: 20, bottom: 18 }

/** A chart this narrow is on a phone, where its text is `text-2xs` rather than 10px. */
const NARROW = 560
/** Half a character of `text-2xs` in the mono face. */
const HALF_CHARACTER = 3.9
/** The least space between two dates on a phone's axis. */
const TICK_GAP = 8

/**
 * A row's whole series, larger, with a crosshair that reads out the day under the pointer or
 * finger. Its labels are the caller's, so it doesn't need to know what a value is.
 */
export function SeriesChart({
  series,
  days,
  label,
  formatValue,
  formatDay,
  extra,
  width,
  height = 150,
}: {
  series: Series
  days: ReadonlyArray<string>
  label: string
  formatValue: (value: number) => string
  formatDay: (day: string) => string
  /** More to read out for a day, such as its token count. */
  extra?: (index: number) => string | null
  width: number
  height?: number
}) {
  const [at, setAt] = useState<number | null>(null)
  const top = niceCeiling(maxOf(series))
  const narrow = width < NARROW
  const left = narrow ? 50 : PAD.left
  const span = width - left - PAD.right - 6
  const step = span / Math.max(1, series.length - 1)
  const x = (index: number) => left + 6 + index * step
  const y = (value: number) => PAD.top + (1 - value / top) * (height - PAD.top - PAD.bottom)
  const points = series.map((value, index): Point => (value == null ? null : [x(index), y(value)]))
  const dates = days.flatMap((day, index) =>
    days.length > 20 ? (/-(01|15)$/.test(day) ? [index] : []) : index % 4 === 0 ? [index] : [],
  )
  const halfDate = (index: number) => formatDay(days[index]).length * HALF_CHARACTER
  const ticks = narrow
    ? dates.reduce<Array<number>>((kept, index) => {
        const previous = kept.at(-1)
        // A date with no room under its own day goes: moved aside, it would name another day.
        const fits =
          x(index) + halfDate(index) <= width &&
          (previous == null ||
            x(index) - halfDate(index) >= x(previous) + halfDate(previous) + TICK_GAP)
        return fits ? [...kept, index] : kept
      }, [])
    : dates

  function follow(event: PointerEvent<SVGSVGElement>) {
    const start = event.currentTarget.getBoundingClientRect().left
    const index = Math.round((event.clientX - start - left - 6) / step)
    setAt(Math.max(0, Math.min(series.length - 1, index)))
  }

  const reading = at == null ? null : series[at]
  const readout =
    at == null
      ? null
      : [formatDay(days[at]), reading == null ? "no data" : formatValue(reading), extra?.(at)]
          .filter((part) => part != null)
          .join(" · ")
  const readoutRoom = narrow ? (readout?.length ?? 0) * HALF_CHARACTER : 90
  // Larger text on a narrow chart would touch the top tick's number, so it stays right of it.
  const readoutStart = narrow ? left + readoutRoom : readoutRoom

  return (
    <svg
      role="img"
      aria-label={label}
      width={width}
      height={height}
      onPointerMove={follow}
      onPointerDown={follow}
      // A lifted finger leaves the day it picked on show.
      onPointerLeave={(event) => {
        if (event.pointerType !== "touch") setAt(null)
      }}
      className={cn("touch-pan-y overflow-visible font-mono", narrow ? "text-2xs" : "text-[10px]")}
    >
      {[top / 2, top].map((value) => (
        <line
          key={value}
          x1={left}
          x2={width - PAD.right}
          y1={y(value)}
          y2={y(value)}
          className="stroke-border opacity-60"
        />
      ))}
      {[0, top / 2, top].map((value) => (
        <text
          key={value}
          x={left - 6}
          y={y(value) + 3.5}
          textAnchor="end"
          className="fill-muted-foreground"
        >
          {value === 0 ? "0" : formatValue(value)}
        </text>
      ))}
      <line
        x1={left}
        x2={width - PAD.right}
        y1={y(0)}
        y2={y(0)}
        className="stroke-muted-foreground"
      />
      {ticks.map((index) => (
        <text
          key={days[index]}
          x={x(index)}
          y={height - 4}
          textAnchor="middle"
          className="fill-muted-foreground"
        >
          {formatDay(days[index])}
        </text>
      ))}
      <path d={areaPath(points, y(0))} className="fill-(--c) opacity-10" />
      <path
        d={linePath(points)}
        className="fill-none stroke-(--c) stroke-2"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {at == null ? null : (
        <>
          <line
            x1={x(at)}
            x2={x(at)}
            y1={PAD.top}
            y2={y(0)}
            strokeDasharray="2 3"
            className="stroke-muted-foreground"
          />
          {reading == null ? null : (
            <circle
              cx={x(at)}
              cy={y(reading)}
              r={4}
              className="stroke-popover fill-(--c) stroke-2"
            />
          )}
          <text
            x={Math.min(width - readoutRoom, Math.max(readoutStart, x(at)))}
            y={11}
            textAnchor="middle"
            className="fill-foreground font-semibold"
          >
            {readout}
          </text>
        </>
      )}
    </svg>
  )
}
