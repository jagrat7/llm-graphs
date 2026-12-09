import type { CategoryKey } from "#/ui/lib/category-graphs"
import type { ChartView } from "#/ui/lib/chart-views"
import type { Metric } from "#/ui/lib/metrics"

import { CATEGORY_GRAPHS } from "#/ui/lib/category-graphs"
import { isChartView } from "#/ui/lib/chart-views"
import { createCookieStore, parseJsonCookie } from "#/ui/lib/cookie-store"
import { METRICS } from "#/ui/lib/metrics"
import { GRAPH_CHOICES_COOKIE } from "#/packages/contracts"

/**
 * What a reader changed on one graph tab's chart. Anything left out follows the settings,
 * which hold the defaults for every graph.
 */
export type GraphChoices = {
  view?: ChartView
  /** Metrics switched to log, or back to linear, on this graph. */
  log?: Partial<Record<Metric, boolean>>
  pareto?: boolean
}

export type SavedGraphChoices = Partial<Record<CategoryKey, GraphChoices>>

function isCategoryKey(value: string): value is CategoryKey {
  return CATEGORY_GRAPHS.some((graph) => graph.key === value)
}

function isMetric(value: string): value is Metric {
  return METRICS.some((metric) => metric === value)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value)
}

/** One graph's choices, keeping only the parts this build understands. */
function parseGraphChoices(value: unknown): GraphChoices {
  if (!isRecord(value)) return {}
  const choices: GraphChoices = {}

  if (isChartView(value.view)) choices.view = value.view
  if (typeof value.pareto === "boolean") choices.pareto = value.pareto
  if (isRecord(value.log)) {
    const log = Object.fromEntries(
      Object.entries(value.log).filter(
        ([metric, on]) => isMetric(metric) && typeof on === "boolean",
      ),
    )
    if (Object.keys(log).length > 0) choices.log = log
  }

  return choices
}

/** Takes the cookie's value already URL-decoded. Tabs and choices this build doesn't know are dropped. */
export function parseSavedGraphChoices(value: string | null | undefined): SavedGraphChoices {
  const parsed = parseJsonCookie(value ?? null)
  if (!isRecord(parsed)) return {}

  return Object.fromEntries(
    Object.entries(parsed).flatMap(([key, choices]) => {
      const kept = parseGraphChoices(choices)

      return isCategoryKey(key) && Object.keys(kept).length > 0 ? [[key, kept]] : []
    }),
  )
}

/** Kept in a cookie, like the picks, so every page load opens each graph as its reader left it. */
const savedGraphChoices = createCookieStore<SavedGraphChoices>({
  name: GRAPH_CHOICES_COOKIE,
  parse: parseSavedGraphChoices,
  isEmpty: (saved) => Object.keys(saved).length === 0,
})

export const readSavedGraphChoices = savedGraphChoices.read

export const saveGraphChoices = savedGraphChoices.save

/**
 * The choices saved for one graph tab, here or in another browser tab, or the request's until
 * this one has any, and a setter for them. A chart no tab describes has none, and saves none.
 */
export function useGraphChoices(saved: SavedGraphChoices, graph: CategoryKey | null) {
  const all = savedGraphChoices.useValue(saved)
  const choices: GraphChoices = graph == null ? {} : (all[graph] ?? {})

  function updateChoices(change: (current: GraphChoices) => GraphChoices) {
    if (graph == null) return
    void saveGraphChoices({ ...all, [graph]: change(choices) })
  }

  return [choices, updateChoices] as const
}
