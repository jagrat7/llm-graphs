import type { AxisState } from "#/ui/components/axis-controls"
import type { GraphPins, ProviderName, ProvidersInfo } from "#/server/api"
import type { GraphSearch } from "./graph-state"

import { metricProviders, type Metric } from "./metrics"

type SourceCategory = ProvidersInfo["sources"][ProviderName]["category"]

export type CategoryGraph = {
  key: string
  label: string
  /** The benchmarks the graph may read its Y axis from. */
  category: SourceCategory
  y: Metric
  x: Metric
  /**
   * Model ids the graph always opens on, ahead of the strongest models, when its axes offer them.
   * They only change the opening selection, never a reader's own or linked picks.
   */
  pinned?: ReadonlyArray<string>
}

/** One graph per subject a reader asks "which model is best at…" about, in tab order. */
export const CATEGORY_GRAPHS = [
  { key: "coding", label: "Coding", category: "coding", y: "score", x: "cost" },
  { key: "image", label: "Image", category: "image", y: "score", x: "cost" },
  {
    key: "video",
    label: "Video",
    category: "video",
    y: "score",
    x: "cost",
    pinned: ["seedance-2-5"],
  },
  {
    key: "text-to-speech",
    label: "Text to speech",
    category: "text-to-speech",
    y: "score",
    x: "duration",
  },
  {
    key: "speech-to-speech",
    label: "Speech to speech",
    category: "speech-to-speech",
    y: "score",
    x: "dynamics",
  },
  {
    key: "speech-to-text",
    label: "Speech to text",
    category: "speech-to-text",
    y: "score",
    x: "cost",
  },
  { key: "agents", label: "Automation", category: "agents", y: "score", x: "cost" },
  { key: "reasoning", label: "Puzzles", category: "reasoning", y: "score", x: "cost" },
  { key: "chat", label: "Writing", category: "preference", y: "score", x: "votes" },
  { key: "speed", label: "Speed", category: "market", y: "speed", x: "price" },
] as const satisfies ReadonlyArray<CategoryGraph>

/** Subjects with no benchmark registered yet, shown so a reader knows they are coming. */
export const UPCOMING_CATEGORIES = [] as const

/** Every subject the row shows, so each can be given its own mark. */
export type CategoryKey = (typeof CATEGORY_GRAPHS | typeof UPCOMING_CATEGORIES)[number]["key"]

/** Task cost and duration follow the Score benchmark, so only the other axes name a source. */
const FOLLOWS_SCORE: ReadonlyArray<Metric> = ["cost", "duration"]

/**
 * The axes a graph reads: the first of `candidates` that publishes both, or else each axis from
 * the first that publishes it. Task cost and duration only ever come with their score. Null when
 * the candidates can't draw it.
 */
export function graphSources(
  y: Metric,
  x: Metric,
  candidates: ReadonlyArray<ProviderName>,
  info: ProvidersInfo,
): (GraphSearch & { xSource?: ProviderName; ySource: ProviderName }) | null {
  const publishing = (metric: Metric) =>
    candidates.filter((candidate) => metricProviders(metric, info).includes(candidate))
  const both = publishing(y).find((candidate) => publishing(x).includes(candidate))
  if (both != null) {
    return { x, y, xSource: FOLLOWS_SCORE.includes(x) ? undefined : both, ySource: both }
  }
  const [ySource] = publishing(y)
  const [xSource] = publishing(x)
  if (ySource == null || xSource == null || FOLLOWS_SCORE.includes(x)) return null

  return { x, y, xSource, ySource }
}

/**
 * The graph's axes, read from the category's most preferred benchmarks.
 * Null when they can't draw it, so a tab never links to an empty chart.
 */
export function categoryGraphSearch(graph: CategoryGraph, info: ProvidersInfo): GraphSearch | null {
  const inCategory = [...metricProviders(graph.y, info), ...metricProviders(graph.x, info)].filter(
    (name) => info.sources[name].category === graph.category,
  )

  return graphSources(graph.y, graph.x, [...new Set(inCategory)], info)
}

/**
 * The category the chart on screen belongs to: the one whose metric is on Y, read from one of
 * its benchmarks. It holds while the reader changes X or switches to another benchmark of the
 * same category, and is null for a chart no category describes.
 */
export function activeCategoryGraph(axes: AxisState, info: ProvidersInfo): CategoryKey | null {
  const { metric, source } = axes.y
  if (metric == null || source == null) return null

  return (
    CATEGORY_GRAPHS.find(
      (graph) => graph.y === metric && info.sources[source].category === graph.category,
    )?.key ?? null
  )
}

const CATEGORY_KEYS: ReadonlyArray<string> = CATEGORY_GRAPHS.map((graph) => graph.key)

export function isCategoryKey(value: unknown): value is CategoryKey {
  return typeof value === "string" && CATEGORY_KEYS.includes(value)
}

/**
 * The open chips a link names, in the order they were picked. A lone key from an older link
 * reads as one chip; unknown keys and repeats are dropped.
 */
export function parseCategoryList(value: unknown): Array<CategoryKey> | undefined {
  const list = typeof value === "string" ? [value] : value
  if (!Array.isArray(list)) return undefined

  return [...new Set(list.filter(isCategoryKey))]
}

/**
 * The chips open after a click on `key`: a plain click opens it alone, Shift adds it to the
 * others, and a click on an open chip closes just that one.
 */
export function toggleCategory(
  open: ReadonlyArray<CategoryKey>,
  key: CategoryKey,
  add: boolean,
): Array<CategoryKey> {
  if (open.includes(key)) return open.filter((each) => each !== key)

  return add ? [...open, key] : [key]
}

/**
 * The Graphs page's open chips, the one whose chart is on screen last. A link without a list
 * opens just the chart's own; an empty list, left by closing the last chip, opens none. A chart
 * no chip describes, as after swapping the axes, keeps the listed chips open.
 */
export function openGraphs(
  active: CategoryKey | null,
  listed: ReadonlyArray<CategoryKey> | undefined,
): Array<CategoryKey> {
  if (active == null) return [...(listed ?? [])]
  if (listed == null) return [active]
  if (listed.length === 0) return []

  return [...listed.filter((key) => key !== active), active]
}

/**
 * The benchmarks the Y axis may switch between with chips open: only their categories', so a
 * pick never moves the chart off them. With none open, every one of them.
 */
export function tabSources(
  sources: ReadonlyArray<ProviderName>,
  graphs: ReadonlyArray<CategoryKey>,
  info: ProvidersInfo,
): Array<ProviderName> {
  const categories = new Set<string>(
    CATEGORY_GRAPHS.filter((graph) => graphs.includes(graph.key)).map((graph) => graph.category),
  )
  if (categories.size === 0) return [...sources]

  return sources.filter((source) => categories.has(info.sources[source].category))
}

/**
 * The models the chart on screen always opens on: its category's pins set through the MCP, or
 * else its pins in code.
 */
export function pinnedModels(
  axes: AxisState,
  info: ProvidersInfo,
  pins: GraphPins = {},
): ReadonlyArray<string> {
  const key = activeCategoryGraph(axes, info)
  if (key == null) return []
  const graph: CategoryGraph | undefined = CATEGORY_GRAPHS.find((each) => each.key === key)

  return pins[key] ?? graph?.pinned ?? []
}
