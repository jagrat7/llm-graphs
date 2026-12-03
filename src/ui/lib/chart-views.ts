/** The ways the 2D chart can draw its models; the link carries the reader's pick as `view`. */
export const CHART_VIEWS = ["scatter", "bars", "quadrant"] as const

export type ChartView = (typeof CHART_VIEWS)[number]

export function isChartView(value: unknown): value is ChartView {
  return CHART_VIEWS.some((view) => view === value)
}
