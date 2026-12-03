import type { CategoryKey } from "#/ui/lib/category-graphs"
import type { ChartView } from "#/ui/lib/chart-views"

import { CATEGORY_GRAPHS } from "#/ui/lib/category-graphs"
import { isChartView } from "#/ui/lib/chart-views"
import { createCookieStore, parseJsonCookie } from "#/ui/lib/cookie-store"

export const CHART_VIEWS_COOKIE = "chart-views"

/** The view a reader last picked on each graph tab; a tab without one lets its data decide. */
export type SavedChartViews = Partial<Record<CategoryKey, ChartView>>

function isCategoryKey(value: string): value is CategoryKey {
  return CATEGORY_GRAPHS.some((graph) => graph.key === value)
}

/** Takes the cookie's value already URL-decoded. Tabs or views this build doesn't know are dropped. */
export function parseSavedChartViews(value: string | null | undefined): SavedChartViews {
  const parsed = parseJsonCookie(value ?? null)
  if (parsed == null || typeof parsed !== "object" || Array.isArray(parsed)) return {}

  return Object.fromEntries(
    Object.entries(parsed).filter(([key, view]) => isCategoryKey(key) && isChartView(view)),
  )
}

/** Kept in a cookie, like the picks, so every page load opens each tab on its reader's view. */
const savedChartViews = createCookieStore<SavedChartViews>({
  name: CHART_VIEWS_COOKIE,
  parse: parseSavedChartViews,
  isEmpty: (views) => Object.keys(views).length === 0,
})

export const readSavedChartViews = savedChartViews.read

export const saveChartViews = savedChartViews.save

/** This tab's saved views, saved here or in another tab, or the request's until it has any. */
export const useSavedChartViews = savedChartViews.useValue
