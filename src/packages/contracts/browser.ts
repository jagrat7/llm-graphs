import { YEAR_MS } from "./time"

/** The cookies the server reads to render a reader's own page, and the browser writes. */
export const SETTINGS_COOKIE = "settings"
export const PICKED_MODELS_COOKIE = "picked-models"
export const GRAPH_CHOICES_COOKIE = "graph-choices"
export const COOKIE_MAX_AGE_MS = YEAR_MS

/** Read by the inline script that sets the theme before the page paints. */
export const THEME_STORAGE_KEY = "theme"

/** Set once a reader closes the Shift-click hint over the category chips, so it never returns. */
export const SHIFT_HINT_DISMISSED_STORAGE_KEY = "shift-hint-dismissed"
