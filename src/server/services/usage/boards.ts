import { USAGE_WINDOW_DAYS } from "#/packages/contracts"

import type { UsageBoard, UsageChange, UsageRow } from "./usage.types"

type Series = ReadonlyArray<number | null>

/** The days, by index, on which at least one of the series has data. */
export function daysWithData(series: ReadonlyArray<Series | undefined>, length: number) {
  return Array.from({ length }, (_, day) => day).filter((day) =>
    series.some((values) => values?.[day] != null),
  )
}

/** The mean of the series on those days, counting only the days it has data; null with none. */
export function meanOn(series: Series, days: ReadonlyArray<number>) {
  const values = days.flatMap((day) => series[day] ?? [])
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length
}

/** The last `USAGE_WINDOW_DAYS` days of the board that have data, by index. */
export function recentDays(board: Pick<UsageBoard, "days" | "rows">) {
  return daysWithData(
    board.rows.map((row) => row.series),
    board.days.length,
  ).slice(-USAGE_WINDOW_DAYS)
}

/**
 * How the row moved: on a daily board the last `USAGE_WINDOW_DAYS` days with data against as
 * many before them, on a weekly one the last week with data against the one before. A model
 * that wasn't there from the start of the earlier stretch is new. Null without a series.
 */
export function changeOf(
  board: Pick<UsageBoard, "cadence" | "days" | "rows">,
  row: Pick<UsageRow, "series">,
): UsageChange | null {
  if (board.cadence == null || row.series == null) return null

  const width = board.cadence === "day" ? USAGE_WINDOW_DAYS : 1
  const days = daysWithData(
    board.rows.map((other) => other.series),
    board.days.length,
  )
  const recent = days.slice(-width)
  const before = days.slice(-2 * width, -width)
  const first = row.series.findIndex((value) => value != null)
  if (before.length < width || first === -1 || first > before[0]) return "new"

  const then = meanOn(row.series, before)
  if (then == null || then === 0) return "new"

  return (meanOn(row.series, recent) ?? 0) / then - 1
}

/**
 * Several sources' token-share boards as one: per model, per day, the mean of the shares of the
 * sources that count the model. A day on which one of those sources published nothing is left
 * empty, so a source that hasn't published yet never drags the others down, and so is a day on
 * which none of them lists the model. A source that published that day without the model counts
 * it at 0. Rows of one source that share a key add up. A model's value is its mean over the
 * board's last days with data, and a model with none there is left out.
 */
export function combineBoards(
  boards: ReadonlyArray<UsageBoard>,
  keyOf: (board: UsageBoard, row: UsageRow) => string,
): Omit<UsageBoard, "source"> & { rows: Array<UsageRow & { counted: Array<number> }> } {
  const days = [...new Set(boards.flatMap((board) => board.days))].toSorted()
  const aligned = boards.map((board) => {
    const at = new Map(board.days.map((day, index) => [day, index]))
    const align = (series: Series | undefined) =>
      days.map((day) => {
        const index = at.get(day)
        return index == null ? null : (series?.[index] ?? null)
      })
    const rows = board.rows.map((row) => ({ row, series: align(row.series) }))
    const published = days.map((_, day) => rows.some(({ series }) => series[day] != null))
    return { board, rows, published }
  })

  const models = new Map<string, { first: UsageRow; counts: Map<number, Array<number | null>> }>()
  aligned.forEach(({ board, rows }, source) => {
    for (const { row, series } of rows) {
      const key = keyOf(board, row)
      const model = models.get(key) ?? { first: row, counts: new Map() }
      const held = model.counts.get(source)
      model.counts.set(
        source,
        held == null
          ? series
          : held.map((value: number | null, day: number) =>
              value == null && series[day] == null ? null : (value ?? 0) + (series[day] ?? 0),
            ),
      )
      models.set(key, model)
    }
  })

  const combined = [...models].map(([key, { first, counts }]) => ({
    key,
    first,
    counted: [...counts.keys()],
    series: days.map((_, day) => {
      const shares = [...counts].map(([source, series]) =>
        aligned[source].published[day] ? series[day] : undefined,
      )
      if (shares.includes(undefined) || shares.every((share) => share == null)) return null
      return shares.reduce<number>((sum, share) => sum + (share ?? 0), 0) / shares.length
    }),
  }))
  const recent = daysWithData(
    combined.map((model) => model.series),
    days.length,
  ).slice(-USAGE_WINDOW_DAYS)
  const rows = combined.flatMap(({ key, first, counted, series }) => {
    const value = meanOn(series, recent)
    return value == null
      ? []
      : [{ id: key, name: first.name, maker: first.maker, value, series, counted }]
  })

  return {
    kind: "api",
    category: null,
    unit: "tokenShare",
    cadence: "day",
    days,
    window: {
      from: recent.length > 0 ? days[recent[0]] : "",
      to: recent.length > 0 ? days[recent[recent.length - 1]] : "",
    },
    asOf:
      boards
        .map((board) => board.asOf)
        .toSorted()
        .at(-1) ?? "",
    rows: rows.toSorted((left, right) => right.value - left.value),
  }
}

/** Highest value first; ties keep the source's order. */
export function ranked<Row extends { value: number }>(rows: ReadonlyArray<Row>) {
  return rows
    .toSorted((left, right) => right.value - left.value)
    .map((row, index) => ({ ...row, rank: index + 1 }))
}
