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
  noUncaughtExceptions,
  noUnhandledPromiseRejections,
} from "@antithesishq/bombadil/browser/defaults"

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

/** How an element reads in a violation: its tag, name and the start of its text. */
function describe(element: Element) {
  const name = element.getAttribute("aria-label")
  const text = (element.textContent ?? "").trim().slice(0, 30)
  return `${element.tagName.toLowerCase()}${name ? `[${name.slice(0, 30)}]` : ""} "${text}"`
}

/**
 * Labels a box cuts short and content that spills out of a bordered box. A box with a border
 * draws its edge, so spilling past it shows; one that clips or scrolls hides the spill, so the
 * search stops there. A truncated label narrower than two letters says nothing.
 */
function layoutFaults(document: Document, window: Window) {
  const squeezed: string[] = []
  const spilling: string[] = []
  for (const element of document.body.querySelectorAll("*")) {
    if (element instanceof SVGElement && element.tagName !== "svg") continue
    const rect = element.getBoundingClientRect()
    if (rect.width <= 1) continue
    const style = window.getComputedStyle(element)
    if (style.visibility === "hidden") continue
    if (
      style.textOverflow === "ellipsis" &&
      element.scrollWidth > element.clientWidth + 1 &&
      element.clientWidth < 2 * parseFloat(style.fontSize)
    ) {
      squeezed.push(`${describe(element)} shows ${element.clientWidth}/${element.scrollWidth}px`)
    }
    if (element.children.length > 0 && element.tagName !== "svg") continue
    for (
      let outer = element.parentElement;
      outer && outer !== document.body;
      outer = outer.parentElement
    ) {
      const outerStyle = window.getComputedStyle(outer)
      if (outerStyle.overflowX !== "visible") break
      if (
        parseFloat(outerStyle.borderLeftWidth) === 0 ||
        parseFloat(outerStyle.borderRightWidth) === 0
      ) {
        continue
      }
      const edge = outer.getBoundingClientRect()
      const past = Math.max(rect.right - edge.right, edge.left - rect.left)
      if (past > 1)
        spilling.push(`${describe(element)} ${Math.round(past)}px past ${describe(outer)}`)
      break
    }
  }

  return { squeezed: squeezed.slice(0, 5), spilling: spilling.slice(0, 5) }
}

const POPUPS = [
  "popover-content",
  "combobox-content",
  "select-content",
  "dropdown-menu-content",
  "dropdown-menu-sub-content",
  "hover-card-content",
  "tooltip-content",
]
  .map((slot) => `[data-slot="${slot}"][data-open]`)
  .join(", ")

/** Open popups that reach past either side of the window, and by how far. */
function offscreenPopups(document: Document, window: Window) {
  return Array.from(document.querySelectorAll(POPUPS)).flatMap((popup) => {
    const { left, right } = popup.getBoundingClientRect()
    const past = Math.max(right - window.innerWidth, -left)

    return past > 1 ? [`${popup.getAttribute("data-slot")} ${Math.round(past)}px off screen`] : []
  })
}

/** The chips a link opens: a list, or a lone key from an older link. */
function chipsInLink(url: URL): Array<string> | null {
  const raw = url.searchParams.get("category")
  if (raw == null) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (Array.isArray(parsed)) return parsed.filter((each) => typeof each === "string")
  } catch {
    // A bare key isn't JSON.
  }
  return [raw]
}

const page = extract((state) => {
  const { document, window } = state
  const url = new URL(window.location.href)
  const frame = document.querySelector('[data-chart-frame="loaded"]')
  const viewSwitch = document.querySelector('[role="group"][aria-label="Chart view"]')
  const toolbar = viewSwitch?.parentElement?.parentElement ?? null
  const categories = chipsInLink(url)
  const examplesSections = (categories ?? []).flatMap((key) => {
    const section = document.getElementById(key)
    return section?.tagName === "SECTION" ? [section] : []
  })
  const sortMenu = document.querySelector('[data-slot="select-trigger"][aria-label="Sort posts"]')
  const plotText = Array.from(
    document.querySelectorAll("svg.ts-chart text"),
    (text) => text.textContent ?? "",
  ).join(" ")

  const activeGraph =
    document
      .querySelector('nav[aria-label="Graphs by category"] [aria-current="page"]')
      ?.getAttribute("data-category") ?? null
  const graphChips = Array.from(
    document.querySelectorAll('nav[aria-label="Graphs by category"] [data-open]'),
    (chip) => ({
      key: chip.getAttribute("data-category") ?? "",
      benchmarks: chip.getAttribute("data-benchmarks") ?? "",
    }),
  )
  // What the reader saved for the graph tab on screen. A page with an opaque origin, such as a
  // sandboxed one, throws on any read of its cookies.
  let saved: { view?: unknown; log?: unknown; pareto?: unknown } = {}
  try {
    const raw = document.cookie
      .split("; ")
      .find((cookie) => cookie.startsWith("graph-choices="))
      ?.slice("graph-choices=".length)
    if (raw != null && activeGraph != null) {
      saved = JSON.parse(decodeURIComponent(raw))[activeGraph] ?? {}
    }
  } catch {
    saved = {}
  }
  const savedLog: Record<string, boolean> = {}
  if (saved.log != null && typeof saved.log === "object") {
    for (const [metric, on] of Object.entries(saved.log)) {
      if (typeof on === "boolean") savedLog[metric] = on
    }
  }
  const axesSheet = document.querySelector('[data-slot="axes-sheet-controls"]')
  // On a phone the toolbar's own copy stays in the page, unseen, beside the sheet's.
  const toolbarControls = frame?.querySelector('[data-slot="chart-controls"]') ?? null
  const switchesIn = (root: Element | null) =>
    root == null
      ? null
      : Array.from(
          root.querySelectorAll("button[aria-pressed]"),
          (button) => `${button.textContent?.trim()} ${button.getAttribute("aria-pressed")}`,
        )
  // Each axis has a picker in the page and, on a phone, another in the open Axes sheet.
  const pickersOf = (axis: "X" | "Y") =>
    Array.from(
      document.querySelectorAll(`[role="combobox"][aria-label="${axis}-axis metric"]`),
      (picker) => picker.textContent ?? "",
    )
  const frontierToggle = Array.from(document.querySelectorAll("button[aria-pressed]")).find(
    (button) => button.textContent?.trim() === "Pareto frontier",
  )

  return {
    path: url.pathname,
    view: url.searchParams.get("view"),
    logInLink: url.searchParams.has("log") || url.searchParams.has("linear"),
    savedView: typeof saved.view === "string" ? saved.view : null,
    savedLog,
    savedPareto: typeof saved.pareto === "boolean" ? saved.pareto : null,
    logToggles: Array.from(document.querySelectorAll("button[data-metric]"), (button) => ({
      metric: button.getAttribute("data-metric") ?? "",
      pressed: button.getAttribute("aria-pressed") === "true",
    })),
    frontierPressed: frontierToggle ? frontierToggle.getAttribute("aria-pressed") === "true" : null,
    activeGraph,
    // The open graph chips, in the row's order, and the category of each one's benchmarks.
    graphChips,
    graphsInLink: url.pathname === "/" ? categories : null,
    // The categories of the Y benchmarks on offer, while that menu is open.
    ySourceCategories: Array.from(
      document.querySelectorAll('[data-axis="Y"][data-source-category]'),
      (option) => option.getAttribute("data-source-category") ?? "",
    ),
    axes: {
      x: url.searchParams.get("x"),
      y: url.searchParams.get("y"),
      xPickers: pickersOf("X"),
      yPickers: pickersOf("Y"),
    },
    sheetSwitches: switchesIn(axesSheet),
    toolbarSwitches: switchesIn(toolbarControls),
    heldKeyEntries: document.querySelectorAll(
      '[data-slot="model-picker-entry"] button[aria-pressed="true"]',
    ).length,
    width: window.innerWidth,
    pageWidth: document.documentElement.scrollWidth,
    layout: layoutFaults(document, window),
    offscreenPopups: offscreenPopups(document, window),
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
    examples: {
      modelsInLink: url.searchParams.has("models"),
      filteredInLink: url.searchParams.has("models") || url.searchParams.has("category"),
      list:
        document
          .querySelector('[data-slot="popover-trigger"][aria-label^="Models, "]')
          ?.getAttribute("aria-label") ?? null,
      clear: document.querySelector('[aria-label="Clear filter"]') != null,
      tabs: box(document.querySelector('nav[aria-label="Examples by category"]')),
      categories,
      // The open chips' own models, as their sections list them; null while none is shown.
      categoryModels:
        examplesSections.length > 0
          ? examplesSections.flatMap((section) =>
              Array.from(section.querySelectorAll("button[data-model]"), (row) =>
                row.getAttribute("data-model"),
              ),
            )
          : null,
      // The subjects whose sections are on the page.
      sections: Array.from(
        document.querySelectorAll("section[aria-labelledby^='examples-']"),
        (section) => section.id,
      ),
      openChips: Array.from(
        document.querySelectorAll('nav[aria-label="Examples by category"] [data-open]'),
        (chip) => chip.getAttribute("data-category") ?? "",
      ),
      offered: Array.from(
        document.querySelectorAll('[data-slot="combobox-item"][data-model]'),
        (option) => ({
          model: option.getAttribute("data-model"),
          picked: option.getAttribute("aria-selected") === "true",
        }),
      ),
      filter: box(document.querySelector('[data-slot="input-group"]')),
      sort: box(sortMenu),
      sortInLink: url.searchParams.get("sort"),
      shownSort: sortMenu?.querySelector('[data-slot="select-value"]')?.textContent?.trim() ?? null,
    },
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

const savedViewMatches = () => {
  const { view, savedView, pressedViews } = page.current
  if (view != null || !isChartView(savedView) || pressedViews == null) return true

  return pressedViews[0] === VIEW_CHARTS[savedView].button
}

/** A graph tab opened without a view in its link shows the view last picked on that tab. */
export const savedViewIsPicked = always(
  now(() => !savedViewMatches()).implies(eventually(savedViewMatches).within(1, "seconds")),
)

const savedLogMatches = () => {
  const { logInLink, logToggles, savedLog } = page.current
  if (logInLink) return true

  return logToggles.every(
    ({ metric, pressed }) => savedLog[metric] == null || savedLog[metric] === pressed,
  )
}

/** A graph tab opened without log axes in its link puts each axis on the scale last picked there. */
export const savedLogScalesApply = always(
  now(() => !savedLogMatches()).implies(eventually(savedLogMatches).within(1, "seconds")),
)

const savedFrontierMatches = () => {
  const { savedPareto, frontierPressed } = page.current

  return savedPareto == null || frontierPressed == null || frontierPressed === savedPareto
}

/** The Pareto switch shows what the reader last set on the graph tab on screen. */
export const savedFrontierApplies = always(
  now(() => !savedFrontierMatches()).implies(eventually(savedFrontierMatches).within(1, "seconds")),
)

const isMetric = (value: string | null): value is keyof typeof METRIC_CONFIG =>
  METRICS.some((metric) => metric === value)

/** Every picker of an axis shows the metric the link names, when the link names one this build knows. */
const pickersShow = (metric: string | null, pickers: ReadonlyArray<string>) =>
  !isMetric(metric) || pickers.every((picker) => picker.includes(METRIC_CONFIG[metric].shortLabel))

const pickersMatch = () => {
  const { x, y, xPickers, yPickers } = page.current.axes

  return pickersShow(x, xPickers) && pickersShow(y, yPickers)
}

/**
 * Each axis picker, in the page and in a phone's Axes sheet, shows the metric the link puts on
 * that axis. The router writes the link a
 * moment before the page redraws from it, so the pickers get a second to catch up.
 */
export const axisPickersMatchTheLink = always(
  now(() => !pickersMatch()).implies(eventually(pickersMatch).within(1, "seconds")),
)

// The sheet asks the drawn 2D chart for its switches, so it has them all, each as the chart does.
const sheetSwitchesMatch = () => {
  const { sheetSwitches, toolbarSwitches } = page.current
  if (sheetSwitches == null || toolbarSwitches == null) return true

  return sheetSwitches.join() === toolbarSwitches.join()
}

/** A phone's Axes sheet offers the chart's own log and Pareto switches, set as the chart is. */
export const axesSheetSwitchesMatchTheChart = always(
  now(() => !sheetSwitchesMatch()).implies(eventually(sheetSwitchesMatch).within(1, "seconds")),
)

/** At most one entry of a phone's model key is held, since the chart highlights one model. */
export const oneKeyEntryIsHeld = always(() => page.current.heldKeyEntries <= 1)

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

const popupsOnScreen = () => page.current.offscreenPopups.length === 0

/**
 * Every open popover, list and menu sits inside the window once a resize settles. A popup is
 * fixed to the window, so one placed wrong never widens the page for the check above to see.
 */
export const popupsStayOnScreen = always(
  now(() => !popupsOnScreen()).implies(eventually(popupsOnScreen).within(1, "seconds")),
)

const labelsReadable = () => page.current.layout.squeezed.length === 0

/** No truncated label is cut to under two letters, once a resize or animation settles. */
export const noLabelSqueezedToNothing = always(
  now(() => !labelsReadable()).implies(eventually(labelsReadable).within(1, "seconds")),
)

const nothingSpills = () => page.current.layout.spilling.length === 0

/** Content stays inside the bordered box it sits in, once a resize or animation settles. */
export const contentStaysInItsBox = always(
  now(() => !nothingSpills()).implies(eventually(nothingSpills).within(1, "seconds")),
)

/** From `sm` up the view switch sits in the middle of the toolbar. */
export const viewSwitchIsCentred = always(() => {
  const { viewSwitch, toolbar, width } = page.current
  if (viewSwitch == null || toolbar == null || width < PHONE_WIDTH) return true
  const middle = (viewSwitch.left + viewSwitch.right) / 2
  const toolbarMiddle = (toolbar.left + toolbar.right) / 2

  return Math.abs(middle - toolbarMiddle) <= 2
})

const examplesFilterMatchesLink = () => {
  const { path, examples } = page.current
  const examplesOnScreen = path === "/examples" && examples.sort != null
  if (!examplesOnScreen || examples.list == null) return true
  if (examples.clear !== examples.filteredInLink) return false

  return examples.modelsInLink || examples.list === "Models, all shown"
}

/**
 * On the examples page, a link with no models filters none out: the list reads all. The clear
 * is offered exactly while the link filters by models or category. The router writes the link a moment before the page redraws from it.
 */
export const examplesFilterMatchesTheLink = always(
  now(() => !examplesFilterMatchesLink()).implies(
    eventually(examplesFilterMatchesLink).within(1, "seconds"),
  ),
)

// With the chart on an open chip, every Y benchmark on offer belongs to an open chip.
const ySourcesStayOnTheTab = () => {
  const { activeGraph, graphChips, ySourceCategories } = page.current
  if (activeGraph == null || graphChips.length === 0) return true
  const open = new Set(graphChips.map((chip) => chip.benchmarks))

  return ySourceCategories.every((category) => open.has(category))
}

/**
 * With graph chips open, the Y axis offers only their benchmarks, so picking one never moves the
 * chart off them. The menu redraws a moment after the link changes.
 */
export const yBenchmarksStayOnTheTab = always(
  now(() => !ySourcesStayOnTheTab()).implies(eventually(ySourcesStayOnTheTab).within(1, "seconds")),
)

// The chart on screen is the open chip's, and the chips are the ones the link lists.
const graphChipsMatchTheLink = () => {
  const { path, activeGraph, graphChips, graphsInLink } = page.current
  if (path !== "/") return true
  if (activeGraph != null && !graphChips.some((chip) => chip.key === activeGraph)) return false
  const listed = new Set(graphsInLink ?? [])

  return graphChips.every((chip) => chip.key === activeGraph || listed.has(chip.key))
}

/**
 * On the Graphs page the chip marked as the chart's is open, and any other open chip is one the
 * link lists. The row redraws a moment after the link changes.
 */
export const graphChipsAgreeWithTheLink = always(
  now(() => !graphChipsMatchTheLink()).implies(
    eventually(graphChipsMatchTheLink).within(1, "seconds"),
  ),
)

// The examples page shows a section only for an open chip, and every chip open is one the link
// lists.
const examplesSectionsMatchChips = () => {
  const { path, examples } = page.current
  if (path !== "/examples" || examples.categories == null) return true
  const listed = new Set(examples.categories)

  return (
    examples.sections.every((key) => listed.has(key)) &&
    examples.openChips.every((key) => listed.has(key))
  )
}

/**
 * The examples page's sections and open chips follow the link's chips. The page redraws a
 * moment after the link changes.
 */
export const examplesSectionsFollowTheChips = always(
  now(() => !examplesSectionsMatchChips()).implies(
    eventually(examplesSectionsMatchChips).within(1, "seconds"),
  ),
)

const examplesFilterMatchesTab = () => {
  const { path, examples } = page.current
  if (path !== "/examples" || examples.categories == null || examples.categoryModels == null) {
    return true
  }
  const inTab = new Set(examples.categoryModels)

  return examples.offered.every((option) => option.picked || inTab.has(option.model))
}

/**
 * With chips open, the examples filter offers only their models, and the ones already picked
 * so they can be removed. The page redraws a moment after the link changes.
 */
export const examplesFilterOffersTheTabsModels = always(
  now(() => !examplesFilterMatchesTab()).implies(
    eventually(examplesFilterMatchesTab).within(1, "seconds"),
  ),
)

/** The examples page's category tabs span exactly the model filter and sort menu under them. */
export const examplesTabsSpanTheFilter = always(() => {
  const { path, examples } = page.current
  if (path !== "/examples" || examples.tabs == null || examples.filter == null) return true
  if (examples.sort == null) return false

  return (
    Math.abs(examples.tabs.left - examples.filter.left) <= 1 &&
    Math.abs(examples.tabs.right - examples.sort.right) <= 1
  )
})

// A link without a sort, or with one the page doesn't know, shows the newest first.
const examplesSortMatchesLink = () => {
  const { path, examples } = page.current
  if (path !== "/examples" || examples.shownSort == null) return true

  return examples.shownSort === (examples.sortInLink === "liked" ? "Most liked" : "Newest")
}

/**
 * The examples page's sort menu shows the link's order. The page redraws a moment after the
 * link changes.
 */
export const examplesSortMatchesTheLink = always(
  now(() => !examplesSortMatchesLink()).implies(
    eventually(examplesSortMatchesLink).within(1, "seconds"),
  ),
)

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
  .concat([
    "/examples",
    "/examples?category=coding",
    "/examples?category=video",
    "/examples?sort=liked",
    "/examples?category=coding&sort=liked",
    `/examples?category=${encodeURIComponent(JSON.stringify(["coding", "video"]))}`,
    `/?category=${encodeURIComponent(JSON.stringify(["image", "coding"]))}`,
    `/?category=${encodeURIComponent(JSON.stringify([]))}`,
    `/usage?category=${encodeURIComponent(JSON.stringify(["coding", "image"]))}`,
    "/examples?sort=oldest",
    `/examples?category=image&models=${encodeURIComponent(JSON.stringify(["claude-opus-5-5"]))}`,
    `/examples?models=${encodeURIComponent(JSON.stringify(["claude-fable-5-2", "gpt-6-2-sol"]))}`,
    `/examples?models=${encodeURIComponent(JSON.stringify(["no-such-model"]))}`,
  ])

const openLink = registerCustomAction("openLink", async (_document, window, link: string) => {
  window.location.assign(link)
})

/**
 * Up to a dozen of the plot's marks, as places to click to pin a point's card. A mark scrolled out
 * of sight has none, and Bombadil fails the run over a point left of or above the page.
 */
const plotMarks = extract(({ document, window }) =>
  Array.from(document.querySelectorAll(".ts-chart__marks [data-ts-key]"))
    .flatMap((mark) => {
      const { left, top, width, height } = mark.getBoundingClientRect()
      const point = { x: left + width / 2, y: top + height / 2 }
      const inSight =
        point.x >= 0 && point.y >= 0 && point.x < window.innerWidth && point.y < window.innerHeight
      if (width <= 0 || height <= 0 || !inSight) return []

      return [{ fingerprint: getFingerprint(mark), point }]
    })
    .slice(0, 12),
)

const SCREENS = [
  { width: 360, height: 800 },
  { width: 390, height: 844 },
  { width: 412, height: 915 },
  { width: 700, height: 900 },
  { width: 1024, height: 768 },
  { width: 1440, height: 900 },
]

/**
 * Plain-text pages Bombadil can't act on: its runtime doesn't load in them, so the spec's own
 * actions can't lead back, and a run whose random subset of actions leaves out Back stays there.
 */
const TEXT_PAGES = new Set(["/llms.txt"])

export const explore = weighted([
  [
    20,
    defaultActions.filter(
      (action) =>
        !(
          typeof action === "object" &&
          ("Click" in action || "DoubleClick" in action) &&
          TEXT_PAGES.has(
            ("Click" in action ? action.Click : action.DoubleClick).fingerprint.href ?? "",
          )
        ),
    ),
  ],
  [3, actions(() => LINKS.map((link) => openLink(link)))],
  [4, actions(() => plotMarks.current.map((mark) => ({ Click: mark })))],
  [1, actions(() => SCREENS.map((screen) => ({ SetViewport: screen })))],
])
