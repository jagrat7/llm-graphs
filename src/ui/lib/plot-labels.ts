import type { PlotData, PlotPoint, PlotSeries } from "#/ui/lib/comparison-plot-data"

import { CHART_POINT_LABEL_SIZE } from "#/ui/lib/chart-styles"
import { PHONE_LAYOUT_WIDTH } from "#/ui/lib/viewport"

/**
 * One annotation per model, pinned to the run's anchor effort: the model name over a
 * small effort tier. Both renderers build their labels from here so a model reads the
 * same whether it has one effort variant or five.
 */
export type SeriesLabel = {
  key: string
  /** Point the label hangs off — `PlotSeries.anchorId`. */
  pointId: string
  name: string
  /** Effort tier shown beneath the name; null when the model exposes no efforts. */
  effort: string | null
  /** The run's colour at the one lightness every name shares, so no name outweighs another. */
  color: string
  /** Every point of the run, so hovering any of them keeps the label lit. */
  ids: Set<string>
}

export const LABEL_NAME_SIZE = CHART_POINT_LABEL_SIZE + 0.5
export const LABEL_EFFORT_SIZE = CHART_POINT_LABEL_SIZE - 1.5
/** The sizes a label is set in, and how the width of its text is estimated. */
export type LabelType = {
  name: number
  effort: number
  width: (text: string, size: number) => number
}
export const LABEL_TYPE: LabelType = {
  name: LABEL_NAME_SIZE,
  effort: LABEL_EFFORT_SIZE,
  width: (text, size) => text.length * size * LABEL_WIDTH_RATIO,
}
/**
 * A phone's names step up to stay readable at arm's length. They are sized glyph by glyph,
 * since the average reserves up to a third too much where every pixel counts.
 */
export const NARROW_LABEL_TYPE: LabelType = {
  name: 12,
  effort: 10,
  width: (text, size) => Array.from(text).reduce((sum, glyph) => sum + glyphRatio(glyph), 0) * size,
}
/** A chart narrower than this is a phone's: names step up and search harder for room. */
export const NARROW_CHART_WIDTH = PHONE_LAYOUT_WIDTH
/** Baseline-to-baseline slack between the name and its effort line. */
export const LABEL_LINE_GAP = 1
/** Distance from the anchor marker's edge to the nearest edge of the label block. */
export const LABEL_PIN_GAP = 5
/** Breathing room enforced between two placed label boxes. */
export const LABEL_COLLISION_GAP = 4
/** Average glyph width as a share of the font size — enough to reserve label boxes. */
export const LABEL_WIDTH_RATIO = 0.56

/** A glyph's advance in the semibold sans as a share of the font size, by its rough shape. */
function glyphRatio(glyph: string) {
  if (/[ .,:'iIjl]/.test(glyph)) return 0.27
  if (/[1frt()/-]/.test(glyph)) return 0.44
  if (/[mwMWOQ]/.test(glyph)) return 0.92
  if (/[A-Z]/.test(glyph)) return 0.72

  return 0.61
}

/** A run's colour at the one lightness every name shares, so no name outweighs another. */
export function seriesLabelColor(color: string) {
  return `oklch(from ${color} var(--vendor-label-l) c h)`
}

function seriesLabelAt(series: PlotSeries, anchor: PlotPoint): SeriesLabel {
  return {
    key: series.key,
    pointId: anchor.id,
    name: series.label,
    effort: anchor.model.effort === "default" ? null : anchor.model.effort.toUpperCase(),
    color: seriesLabelColor(series.color),
    ids: new Set(series.points.map((point) => point.id)),
  }
}

/** Whether a run stays lit: nothing is highlighted from outside, or it is that model. */
export function isLit(series: PlotSeries, highlight: string | null) {
  return highlight == null || series.points[0]?.model.model === highlight
}

function anchorOf(series: PlotSeries) {
  return series.points.find((point) => point.id === series.anchorId) ?? series.points[0]
}

export function buildSeriesLabels(data: PlotData): Array<SeriesLabel> {
  return data.series.map((series) => seriesLabelAt(series, anchorOf(series)))
}

/**
 * Fallback anchors for one run: the shared effort tier first, then outwards one effort
 * level at a time, stepping up before down. A renderer walks these when the preferred
 * point has no free space, so a crowded corner labels the neighbouring effort of the
 * same model rather than stacking two names on one dot.
 */
export function seriesLabelCandidates(series: PlotSeries): Array<SeriesLabel> {
  const anchor = anchorOf(series)
  const rest = series.points
    .filter((point) => point.id !== anchor.id)
    .toSorted((left, right) => {
      const leftStep = left.model.effortOrder - anchor.model.effortOrder
      const rightStep = right.model.effortOrder - anchor.model.effortOrder

      return Math.abs(leftStep) - Math.abs(rightStep) || rightStep - leftStep
    })

  return [anchor, ...rest].map((point) => seriesLabelAt(series, point))
}

/** Estimated block size, so neither renderer has to measure text. */
export function labelBlockSize(label: SeriesLabel, type = LABEL_TYPE) {
  const nameWidth = type.width(label.name, type.name)
  const effortWidth = label.effort == null ? 0 : type.width(label.effort, type.effort)

  return {
    width: Math.max(nameWidth, effortWidth),
    height: label.effort == null ? type.name : type.name + LABEL_LINE_GAP + type.effort,
  }
}

export type LabelPosition = { x: number; y: number }

export type LabelBounds = { left: number; top: number; right: number; bottom: number }

/** A stretch of a line, a run's between two of its markers or one the chart rules itself. */
export type Segment = { key: string; from: LabelPosition; to: LabelPosition }

/**
 * Where a name sits against its marker: on one side of it, and slid along that side, from
 * starting level with the marker (0) through centred on it (0.5) to ending level with it (1).
 */
type LabelSide = { edge: "right" | "left" | "top" | "bottom"; align: number }

export type PlacedLabel = SeriesLabel & {
  x: number
  nameY: number
  effortY: number
  anchor: "start" | "middle" | "end"
  /** Which side of its marker the name sits on, and how far out, so a later frame can keep it. */
  side: LabelSide
  gap: number
  box: LabelBounds
}

const centred = (edge: LabelSide["edge"]): LabelSide => ({ edge, align: 0.5 })
/** Sides tried per label; the run's alternating placement picks which order it uses. */
const LABEL_SIDES_TOP = (["right", "left", "top", "bottom"] as const).map(centred)
const LABEL_SIDES_BOTTOM = (["left", "right", "bottom", "top"] as const).map(centred)
/** Tried after the centred sides in a narrow plot, where those often meet an edge or a marker. */
const NARROW_SIDES = ([0, 1, 0.25, 0.75] as const).flatMap((align) =>
  (["top", "bottom", "right", "left"] as const).map((edge): LabelSide => ({ edge, align })),
)
/** Tried in order; the wider gaps only matter once every effort of a run is boxed in. */
const LABEL_GAP_STEPS = [LABEL_PIN_GAP, LABEL_PIN_GAP + 12, LABEL_PIN_GAP + 26]
/** Finer, and no further than a name still reads as its marker's among so many others. */
const NARROW_GAP_STEPS = [LABEL_PIN_GAP, LABEL_PIN_GAP + 5, LABEL_PIN_GAP + 11, LABEL_PIN_GAP + 18]
/** Names may come closer to a marker in a narrow plot; two names never do. */
const NARROW_MARKER_GAP = 1
/** What crossing a line is worth in pixels of drift: a name moves this much further to clear one. */
const LINE_CROSSING_COST = 14
const OWN_LINE_CROSSING_COST = 6
/** Times a narrow plot starts over with the names that found no room placed first. */
const MAX_REORDERS = 12
/** Steps of the search for a highlighted name that fits beside none of its markers. */
const FORCED_STEP = 6
/** What each square pixel of marker under a forced name is worth in pixels of drift. */
const COVERING_COST = 10

/** Whether two boxes come within `gap` pixels of each other. */
export function boxesOverlap(a: LabelBounds, b: LabelBounds, gap = 0) {
  return (
    a.left < b.right + gap &&
    a.right > b.left - gap &&
    a.top < b.bottom + gap &&
    a.bottom > b.top - gap
  )
}

function overlaps(box: LabelBounds, taken: ReadonlyArray<LabelBounds>, gap = LABEL_COLLISION_GAP) {
  return taken.some((other) => boxesOverlap(box, other, gap))
}

function overlapArea(a: LabelBounds, b: LabelBounds) {
  const width = Math.min(a.right, b.right) - Math.max(a.left, b.left)
  const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)

  return Math.max(0, width) * Math.max(0, height)
}

/** Whether a line segment passes through a box: it does while some stretch is inside both spans. */
function crosses({ left, right, top, bottom }: LabelBounds, { from, to }: Segment) {
  let enter = 0
  let leave = 1

  for (const [start, delta, low, high] of [
    [from.x, to.x - from.x, left, right],
    [from.y, to.y - from.y, top, bottom],
  ]) {
    if (delta === 0) {
      if (start < low || start > high) return false
      continue
    }

    const first = (low - start) / delta
    const second = (high - start) / delta

    enter = Math.max(enter, Math.min(first, second))
    leave = Math.min(leave, Math.max(first, second))
  }

  return enter <= leave
}

/** Block geometry for one candidate side at `gap` pixels out from the anchor marker's edge. */
function labelBox(
  { edge, align }: LabelSide,
  anchor: LabelPosition,
  { width, height }: { width: number; height: number },
  gap: number,
  inset: number,
): LabelBounds {
  const reach = gap + inset
  const beside = edge === "right" || edge === "left"
  const left = beside
    ? edge === "right"
      ? anchor.x + reach
      : anchor.x - reach - width
    : anchor.x - inset - (width - 2 * inset) * align
  const top = beside
    ? anchor.y - height * align
    : edge === "top"
      ? anchor.y - reach - height
      : anchor.y + reach

  return { left, right: left + width, top, bottom: top + height }
}

function textAnchor({ edge, align }: LabelSide): PlacedLabel["anchor"] {
  if (edge === "right" || (edge !== "left" && align === 0)) return "start"
  if (edge === "left" || align === 1) return "end"

  return "middle"
}

function boxDistance(a: LabelBounds, b: LabelBounds) {
  return Math.hypot(
    Math.max(0, a.left - b.right, b.left - a.right),
    Math.max(0, a.top - b.bottom, b.top - a.bottom),
  )
}

/** One free place for a run's name, before the other names are down. */
type Spot = {
  label: SeriesLabel
  side: LabelSide
  gap: number
  anchor: LabelPosition
  inset: number
  box: LabelBounds
}

/** The stretches of every run's line, each knowing whose it is. */
function runSegments(data: PlotData, positions: ReadonlyMap<string, LabelPosition>) {
  return data.series.flatMap((series) =>
    series.points.slice(1).flatMap((point, index): Array<Segment> => {
      const from = positions.get(series.points[index].id)
      const to = positions.get(point.id)

      return from && to ? [{ key: series.key, from, to }] : []
    }),
  )
}

/** The box each marker takes up, `markerHalf` out from its point on every side. */
export function markerBoxes(
  points: ReadonlyArray<PlotPoint>,
  positions: ReadonlyMap<string, LabelPosition>,
  markerHalf: (point: PlotPoint) => number,
) {
  return points.flatMap((point): Array<LabelBounds> => {
    const position = positions.get(point.id)
    if (!position) return []

    const half = markerHalf(point)

    return [
      {
        left: position.x - half,
        right: position.x + half,
        top: position.y - half,
        bottom: position.y + half,
      },
    ]
  })
}

/**
 * One label per model, pinned beside a point of its run. Candidates are searched effort
 * first: all four sides of every effort at the tight pin gap, then the same sweep further
 * out. A model whose every candidate collides or leaves the plot goes unlabelled — its
 * marker still carries the name in the tooltip and the legend, whereas a name stacked on
 * another model's reads as the wrong model.
 *
 * A `narrow` plot holds the same names in less room, so it searches harder: it also slides
 * a name along each side of its marker, moves a little further to clear a line or another
 * model's marker, and starts over with the names that missed out placed first. Effort tiers go
 * in last, where there is room left, so a tier never costs a name.
 *
 * A `forced` run is named even where it would go unlabelled: it then picks its spot before
 * every other run, over a marker if it must, though never over another name.
 *
 * While the chart is `moving`, a `held` name whose spot is still clear just follows its marker, and
 * only the names it has lost are searched for, so a frame stays cheap and names don't hop about.
 *
 * `markerHalf` is half a marker's box, so labels and other markers keep clear of logos.
 */
export function placeSeriesLabels(
  data: PlotData,
  positions: ReadonlyMap<string, LabelPosition>,
  bounds: LabelBounds,
  markerHalf: (point: PlotPoint) => number,
  {
    obstacles = [],
    rules = [],
    efforts = true,
    narrow = false,
    forced = () => false,
    held = new Map(),
    moving = false,
  }: {
    /** Boxes the chart has already written in, which names keep clear of. */
    obstacles?: ReadonlyArray<LabelBounds>
    /** Lines the chart rules through the plot, which a narrow one moves names off. */
    rules?: ReadonlyArray<Segment>
    /** Whether each name carries its effort tier beneath it. */
    efforts?: boolean
    /** Whether this is a phone's plot; see `NARROW_CHART_WIDTH`. */
    narrow?: boolean
    forced?: (series: PlotSeries) => boolean
    /** A turning cube's names from the last frame, by run: each keeps its spot while it's free. */
    held?: ReadonlyMap<string, PlacedLabel>
    /** Whether the points are on their way somewhere, with a still frame to follow. */
    moving?: boolean
  } = {},
): Array<PlacedLabel> {
  const type = narrow ? NARROW_LABEL_TYPE : LABEL_TYPE
  // Markers are seeded as occupied so a name never lands on another model's logo or dot.
  const markers = markerBoxes(data.points, positions, markerHalf)
  const occupied = [...obstacles, ...markers]
  const lines = narrow ? [...rules, ...runSegments(data, positions)] : []
  const free = (box: LabelBounds) =>
    box.left >= bounds.left &&
    box.right <= bounds.right &&
    box.top >= bounds.top &&
    box.bottom <= bounds.bottom &&
    !overlaps(box, markers, narrow ? NARROW_MARKER_GAP : LABEL_COLLISION_GAP) &&
    !overlaps(box, obstacles)
  const crossingCost = (key: string, box: LabelBounds) =>
    lines.reduce(
      (cost, line) =>
        crosses(box, line)
          ? Math.max(cost, line.key === key ? OWN_LINE_CROSSING_COST : LINE_CROSSING_COST)
          : cost,
      0,
    )

  /** Every free spot beside one run's markers, best first. */
  function spotsFor(series: PlotSeries): Array<Spot> {
    const sides = series.labelPlacement === "top" ? LABEL_SIDES_TOP : LABEL_SIDES_BOTTOM
    const anchors = seriesLabelCandidates(series).flatMap((candidate) => {
      const label = efforts && !narrow ? candidate : { ...candidate, effort: null }
      const anchor = positions.get(label.pointId)
      const point = data.pointById.get(label.pointId)

      return anchor && point
        ? [{ label, anchor, size: labelBlockSize(label, type), inset: markerHalf(point) }]
        : []
    })
    // Gap is the outer loop, so a label hops every effort level before it drifts outward.
    const spots = (narrow ? NARROW_GAP_STEPS : LABEL_GAP_STEPS)
      .flatMap((gap) =>
        anchors.flatMap(({ label, anchor, size, inset }) =>
          (narrow ? [...sides, ...NARROW_SIDES] : sides).map((side) => ({
            label,
            side,
            gap,
            anchor,
            inset,
            box: labelBox(side, anchor, size, gap, inset),
          })),
        ),
      )
      .filter(({ box }) => free(box))

    if (!narrow) return spots

    const last = held.get(series.key)
    const isHeld = (spot: Spot) =>
      last?.pointId === spot.label.pointId && last.side === spot.side && last.gap === spot.gap
    const others = markerBoxes(
      data.points.filter((point) => point.seriesKey !== series.key),
      positions,
      markerHalf,
    )

    return spots
      .flatMap((spot) => {
        if (isHeld(spot)) return [{ spot, cost: 0 }]

        const nearest = Math.min(Infinity, ...others.map((other) => boxDistance(spot.box, other)))
        // A drifted name right beside another model's marker reads as that model's.
        if (spot.gap > LABEL_PIN_GAP && nearest < spot.gap / 2) return []

        const misread = Math.max(0, spot.gap - nearest)

        return [{ spot, cost: spot.gap + misread + crossingCost(series.key, spot.box) }]
      })
      .toSorted((left, right) => left.cost - right.cost)
      .map(({ spot }) => spot)
  }

  /** Where a run's last name sits now that its marker has moved, if nothing is in its way there. */
  function heldSpot(series: PlotSeries): Spot | undefined {
    const last = held.get(series.key)
    const anchor = last && positions.get(last.pointId)
    const point = last && data.pointById.get(last.pointId)
    // A forced name put down away from its markers has no spot beside one to follow.
    if (!last || !anchor || !point || last.gap === 0) return undefined

    const label = { ...last, effort: null }
    const inset = markerHalf(point)
    const box = labelBox(last.side, anchor, labelBlockSize(label, type), last.gap, inset)

    return free(box) ? { label, side: last.side, gap: last.gap, anchor, inset, box } : undefined
  }

  const following = new Map<string, Spot>()

  if (moving) {
    for (const series of data.series) {
      const spot = heldSpot(series)
      const names = [...following.values()].map(({ box }) => box)

      if (spot && !overlaps(spot.box, names)) following.set(series.key, spot)
    }
  }

  const spots = new Map(
    data.series.map((series) => {
      const spot = following.get(series.key)

      return [series.key, spot ? [spot] : spotsFor(series)]
    }),
  )

  /**
   * Gives each run in turn its best spot clear of the names already down. `settled` is an
   * earlier attempt a forced name has to break into, moving as few of the others as it can.
   */
  function attempt(order: ReadonlyArray<PlotSeries>, settled?: ReadonlyMap<string, Spot>) {
    const chosen = new Map<string, Spot>()
    const names: Array<LabelBounds> = []
    const settledNames = [...(settled?.values() ?? [])].map(({ box }) => box)

    for (const series of order) {
      const beside = spots.get(series.key) ?? []
      const undisturbing = beside.filter(({ box }) => !overlaps(box, settledNames))
      const kept = settled?.get(series.key)
      const spot =
        [...(kept ? [kept] : undisturbing), ...beside].find(({ box }) => !overlaps(box, names)) ??
        (settled && forced(series)
          ? leastCoveringSpot(series, positions, bounds, occupied, names, type)
          : undefined)

      if (!spot) continue

      names.push(spot.box)
      chosen.set(series.key, spot)
    }

    return chosen
  }

  let order = data.series.toSorted(
    (left, right) =>
      Number(following.has(right.key)) - Number(following.has(left.key)) ||
      Number(held.has(right.key)) - Number(held.has(left.key)),
  )
  let chosen = attempt(order)

  if (narrow && !moving) {
    let latest = chosen

    for (let round = 0; round < MAX_REORDERS && latest.size < order.length; round += 1) {
      order = order.toSorted(
        (left, right) => Number(latest.has(left.key)) - Number(latest.has(right.key)),
      )
      latest = attempt(order)
      if (latest.size > chosen.size) chosen = latest
    }
  }

  if (data.series.some((series) => forced(series) && !chosen.has(series.key))) {
    chosen = attempt(
      data.series.toSorted((left, right) => Number(forced(right)) - Number(forced(left))),
      chosen,
    )
  }

  if (narrow && efforts) {
    for (const [key, spot] of chosen) {
      const effort = data.pointById.get(spot.label.pointId)?.model.effort
      if (effort == null || effort === "default" || spot.gap === 0) continue

      const label = { ...spot.label, effort: effort.toUpperCase() }
      const size = labelBlockSize(label, type)
      const box = labelBox(spot.side, spot.anchor, size, spot.gap, spot.inset)
      const names = [...chosen].flatMap(([other, { box: taken }]) => (other === key ? [] : [taken]))

      if (
        free(box) &&
        !overlaps(box, names) &&
        crossingCost(key, box) <= crossingCost(key, spot.box)
      ) {
        chosen.set(key, { ...spot, label, box })
      }
    }
  }

  return data.series.flatMap((series) => {
    const spot = chosen.get(series.key)

    return spot ? [placedAt(spot, type)] : []
  })
}

/**
 * The place for a forced name with no room beside any of its markers: clear of the other
 * names, covering as little as possible, and nearest its run's anchor after that.
 */
function leastCoveringSpot(
  series: PlotSeries,
  positions: ReadonlyMap<string, LabelPosition>,
  bounds: LabelBounds,
  occupied: ReadonlyArray<LabelBounds>,
  names: ReadonlyArray<LabelBounds>,
  type: LabelType,
): Spot | undefined {
  const candidate = seriesLabelCandidates(series).find(({ pointId }) => positions.has(pointId))
  const anchor = candidate && positions.get(candidate.pointId)
  if (!candidate || !anchor) return undefined

  const label = { ...candidate, effort: null }
  const { width, height } = labelBlockSize(label, type)
  let best: Spot | undefined
  let lowest = Infinity

  for (let top = bounds.top; top + height <= bounds.bottom; top += FORCED_STEP) {
    for (let left = bounds.left; left + width <= bounds.right; left += FORCED_STEP) {
      const box = { left, right: left + width, top, bottom: top + height }
      if (overlaps(box, names)) continue

      const covered = occupied.reduce((sum, other) => sum + overlapArea(box, other), 0)
      const drift = Math.hypot(left + width / 2 - anchor.x, top + height / 2 - anchor.y)
      const cost = covered * COVERING_COST + drift

      if (cost < lowest) {
        lowest = cost
        best = { label, side: centred("right"), gap: 0, anchor, inset: 0, box }
      }
    }
  }

  return best
}

function placedAt({ label, side, gap, box }: Spot, type: LabelType): PlacedLabel {
  const anchor = textAnchor(side)
  const nameY = box.top + type.name

  return {
    ...label,
    side,
    gap,
    x: anchor === "start" ? box.left : anchor === "end" ? box.right : (box.left + box.right) / 2,
    nameY,
    effortY: nameY + LABEL_LINE_GAP + type.effort,
    anchor,
    box,
  }
}
