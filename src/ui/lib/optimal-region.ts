import type { PlotAxis } from "#/ui/lib/comparison-plot-data"
import type { Metric } from "#/ui/lib/metrics"

import { idealEnd } from "#/ui/lib/metrics"

/** A span along one axis, in unit fractions of the plot: 0 is the low end, 1 the high. */
export type UnitSpan = { from: number; to: number }

export type OptimalRegion = {
  spans: Record<PlotAxis, UnitSpan>
  /** The corner every axis wants, in unit fractions; an axis with no ideal sits mid-way. */
  corner: Record<PlotAxis, number>
}

function span(metric: Metric): UnitSpan {
  const end = idealEnd(metric)

  return end === "higher"
    ? { from: 0.5, to: 1 }
    : end === "lower"
      ? { from: 0, to: 0.5 }
      : { from: 0, to: 1 }
}

function cornerOf(metric: Metric) {
  const end = idealEnd(metric)

  return end === "higher" ? 1 : end === "lower" ? 0 : 0.5
}

/**
 * The part of the cube where a model is on the better half of every axis that has one:
 * the 3D counterpart of the quadrant view's best corner. An axis with no better end, such
 * as vote count, spans the whole way. With fewer than two axes that have an ideal, the
 * region is a slab rather than a corner and says little, so there is none.
 */
export function optimalRegion(metrics: Record<PlotAxis, Metric>): OptimalRegion | null {
  const directed = [metrics.x, metrics.y, metrics.z].filter((metric) => idealEnd(metric) != null)

  if (directed.length < 2) return null

  return {
    spans: { x: span(metrics.x), y: span(metrics.y), z: span(metrics.z) },
    corner: { x: cornerOf(metrics.x), y: cornerOf(metrics.y), z: cornerOf(metrics.z) },
  }
}
