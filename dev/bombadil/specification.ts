/**
 * Bombadil explores the comparison page at random, clicking, typing, scrolling, resizing and
 * following deep links, and checks these properties in every state it reaches. Run it with
 * `bun run test:bombadil`; the Bombadil section of AGENTS.md says how and why it runs against a build.
 */
import { always, eventually, now } from "@antithesishq/bombadil"
import {
  actions,
  extract,
  getFingerprint,
  registerCustomAction,
  weighted,
} from "@antithesishq/bombadil/browser"
import { defaultActions } from "@antithesishq/bombadil/browser/defaults"

import { CHART_VIEWS, isChartView } from "../../src/ui/lib/chart-views.ts"
import { METRIC_CONFIG, METRICS } from "../../src/ui/lib/metrics.ts"

export {
  noConsoleErrors,
  noHttpErrorCodes,
  noUnhandledPromiseRejections,
} from "@antithesishq/bombadil/browser/defaults"

/**
 * React reports a hydration it had to redo as an uncaught error, though the page recovers.
 * Bombadil clicks within a few milliseconds of a page load, so it reaches two of these that
 * a reader rarely does, neither ours to fix here: a link followed mid-hydration trips
 * TanStack Router (TanStack/router#8198), and a dialog opened before `<body>` hydrates puts
 * its portal where React expects the server's HTML. Every other uncaught error still fails.
 */
const RECOVERED_HYDRATION =
  /Minified React error #(418|422|520)\b|There was an error (while hydrating|during concurrent rendering)|Hydration failed because/

const uncaughtErrors = extract((state) =>
  state.errors.uncaughtExceptions
    .map(({ text, remote_object }) => `${text} ${remote_object?.description?.split("\n")[0] ?? ""}`)
    .filter((text) => text.startsWith("Uncaught") && !text.startsWith("Uncaught (in promise)"))
    .filter((text) => !RECOVERED_HYDRATION.test(text)),
)

export const noUncaughtExceptions = always(() => uncaughtErrors.current.length === 0)

/** The accessible name each view's button has, and how its drawn chart describes itself. */
const VIEW_CHARTS = {
  scatter: { button: "Scatter", label: /^2D scatter plot/ },
  bars: { button: "Bars", label: /^Bar chart of/ },
  quadrant: { button: "Quadrant", label: /^Quadrant chart of/ },
} as const

const PHONE_WIDTH = 640

type Rect = { left: number; top: number; right: number; bottom: number; width: number }

function box(element: Element | null): Rect | null {
  if (!element) return null
  const { left, top, right, bottom, width } = element.getBoundingClientRect()

  return width > 0 ? { left, top, right, bottom, width } : null
}

const page = extract((state) => {
  const { document, window } = state
  const url = new URL(window.location.href)
  const frame = document.querySelector('[data-chart-frame="loaded"]')
  const viewSwitch = document.querySelector('[role="group"][aria-label="Chart view"]')
  const toolbar = viewSwitch?.parentElement?.parentElement ?? null
  const plotText = Array.from(
    document.querySelectorAll("svg.ts-chart text"),
    (text) => text.textContent ?? "",
  ).join(" ")

  return {
    path: url.pathname,
    view: url.searchParams.get("view"),
    axes: {
      x: url.searchParams.get("x"),
      y: url.searchParams.get("y"),
      xPicker:
        document.querySelector('[role="combobox"][aria-label="X-axis metric"]')?.textContent ??
        null,
      yPicker:
        document.querySelector('[role="combobox"][aria-label="Y-axis metric"]')?.textContent ??
        null,
    },
    width: window.innerWidth,
    pageWidth: document.documentElement.scrollWidth,
    frameDrawn: frame != null,
    is3D: url.searchParams.has("z"),
    chartLabel: frame?.querySelector("svg.ts-chart")?.getAttribute("aria-label") ?? null,
    pressedViews: viewSwitch
      ? Array.from(
          viewSwitch.querySelectorAll('button[aria-pressed="true"]'),
          (button) => button.getAttribute("aria-label") ?? "",
        )
      : null,
    viewSwitch: box(viewSwitch),
    toolbar: box(toolbar),
    tooltip: box(document.querySelector(".ts-chart-tooltip")),
    text: `${document.body.innerText} ${plotText}`,
  }
})

/** The 2D chart shows exactly one view as picked, and it is the one drawn. */
export const viewSwitchShowsTheDrawnView = always(() => {
  const { pressedViews, chartLabel } = page.current
  if (pressedViews == null) return true
  if (pressedViews.length !== 1) return false
  if (chartLabel == null) return true
  const drawn = Object.values(VIEW_CHARTS).find((chart) => chart.label.test(chartLabel))

  return drawn?.button === pressedViews[0]
})

const viewMatchesLink = () => {
  const { view, pressedViews } = page.current
  if (pressedViews == null || !isChartView(view)) return true

  return pressedViews[0] === VIEW_CHARTS[view].button
}

/** A view named in the link is the view the switch shows, once the page redraws from it. */
export const viewInLinkIsPicked = always(
  now(() => !viewMatchesLink()).implies(eventually(viewMatchesLink).within(1, "seconds")),
)

const isMetric = (value: string | null): value is keyof typeof METRIC_CONFIG =>
  METRICS.some((metric) => metric === value)

/** A picker shows the metric the link names, when the link names one this build knows. */
const pickerShows = (metric: string | null, picker: string | null) =>
  picker == null || !isMetric(metric) || picker.includes(METRIC_CONFIG[metric].shortLabel)

const pickersMatch = () => {
  const { x, y, xPicker, yPicker } = page.current.axes

  return pickerShows(x, xPicker) && pickerShows(y, yPicker)
}

/**
 * Each axis picker shows the metric the link puts on that axis. The router writes the link a
 * moment before the page redraws from it, so the pickers get a second to catch up.
 */
export const axisPickersMatchTheLink = always(
  now(() => !pickersMatch()).implies(eventually(pickersMatch).within(1, "seconds")),
)

/** Nothing on the page reads as a value that failed to compute or format. */
export const noBrokenValues = always(
  () => !/\bNaN\b|\bundefined\b|\bInfinity\b|\[object Object\]/.test(page.current.text),
)

const fitsWidth = () => page.current.pageWidth <= page.current.width + 1

/**
 * The page never scrolls sideways; wide content scrolls inside its own box. A popover open
 * as the window shrinks takes a frame to move back in, so the page gets a second to fit.
 */
export const noSidewaysPageScroll = always(
  now(() => !fitsWidth()).implies(eventually(fitsWidth).within(1, "seconds")),
)

/** From `sm` up the view switch sits in the middle of the toolbar. */
export const viewSwitchIsCentred = always(() => {
  const { viewSwitch, toolbar, width } = page.current
  if (viewSwitch == null || toolbar == null || width < PHONE_WIDTH) return true
  const middle = (viewSwitch.left + viewSwitch.right) / 2
  const toolbarMiddle = (toolbar.left + toolbar.right) / 2

  return Math.abs(middle - toolbarMiddle) <= 2
})

/** A point's card stays on screen. */
export const tooltipStaysOnScreen = always(() => {
  const { tooltip, width } = page.current
  if (tooltip == null) return true

  return tooltip.left >= -1 && tooltip.right <= width + 1 && tooltip.top >= -1
})

/** The comparison page settles on a drawn chart, or a message, soon after it is opened. */
export const chartSettles = always(
  now(() => page.current.path === "/").implies(
    eventually(
      () =>
        page.current.path !== "/" || page.current.frameDrawn || /No models/.test(page.current.text),
    ).within(15, "seconds"),
  ),
)

const PAIRS: Array<[string, string]> = METRICS.flatMap((x, index) =>
  METRICS.slice(index + 1, index + 4).map((y): [string, string] => [x, y]),
)

/** Links a reader could share: metric pairs, each view, and log scales on either axis. */
const LINKS = PAIRS.flatMap(([x, y], index) => {
  const view = CHART_VIEWS[index % CHART_VIEWS.length]
  const log = index % 3 === 0 ? `&log=${x}` : index % 3 === 1 ? `&log=${y}` : ""

  return [`/?x=${x}&y=${y}&view=${view}${log}`, `/?x=${y}&y=${x}${log}`]
})
  .concat(
    // The benchmarks with data on every machine, so most links draw a chart.
    ["frontierCode", "arcPrize", "automationBench", "designArena", "designArenaVideo"].flatMap(
      (source) =>
        CHART_VIEWS.flatMap((view) => [
          `/?x=cost&y=score&ySource=${source}&view=${view}`,
          `/?x=cost&y=score&ySource=${source}&view=${view}&log=cost`,
          `/?x=score&y=cost&ySource=${source}&view=${view}`,
        ]),
    ),
  )
  .concat(["/?view=bars", "/?view=quadrant", "/?x=cost&y=score&z=price", "/?view=nonsense"])

const openLink = registerCustomAction("openLink", async (_document, window, link: string) => {
  window.location.assign(link)
})

/** Up to a dozen of the plot's marks, as places to click to pin a point's card. */
const plotMarks = extract((state) =>
  Array.from(state.document.querySelectorAll(".ts-chart__marks [data-ts-key]"))
    .slice(0, 12)
    .flatMap((mark) => {
      const { left, top, width, height } = mark.getBoundingClientRect()
      if (width <= 0 || height <= 0) return []

      return [
        {
          fingerprint: getFingerprint(mark),
          point: { x: left + width / 2, y: top + height / 2 },
        },
      ]
    }),
)

const SCREENS = [
  { width: 390, height: 844 },
  { width: 700, height: 900 },
  { width: 1024, height: 768 },
  { width: 1440, height: 900 },
]

export const explore = weighted([
  [20, defaultActions],
  [3, actions(() => LINKS.map((link) => openLink(link)))],
  [4, actions(() => plotMarks.current.map((mark) => ({ Click: mark })))],
  [1, actions(() => SCREENS.map((screen) => ({ SetViewport: screen })))],
])
