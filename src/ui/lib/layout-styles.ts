/** The plot's row of `GRAPHS_PAGE_CLASS`, whether its chart is loading, empty or drawn. */
const PHONE_PLOT_CLASS = "max-sm:col-span-2 max-sm:row-start-4 max-sm:min-h-[max(24rem,58svh)]"

/**
 * A chart takes whatever height its page leaves below the controls (see `PAGE_FILL_CLASS`), so
 * a tall screen gets a tall plot instead of a guessed height and a gap below it. The floor keeps
 * it a readable plot in a short window, where the page scrolls instead. Small-viewport units, so
 * a mobile browser's toolbar showing or hiding never resizes the plot. The bar view keeps its
 * plot at least as wide as its bars need, scrolling sideways past that.
 */
export const CHART_FRAME_CLASS = `min-h-[32rem] flex-1 ${PHONE_PLOT_CLASS}`

/**
 * The Graphs page. A phone lays it out as a grid: the chips, a toolbar with the Axes button at
 * its right, any alert, the plot, the model picker, then Examples, Import and Share. A drawn
 * chart owns three of those rows, and the picker goes between two of them, so its boxes step
 * aside there (`max-sm:contents`) and its parts take their rows themselves. The last row holds
 * its height while the chart loads, so the plot doesn't shrink once it fills.
 */
export const GRAPHS_PAGE_CLASS =
  "max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:grid-rows-[auto_var(--control-lg)_auto_1fr_auto_minmax(var(--control-lg),auto)]"
/** A drawn chart's own box: its toolbar over its plot. */
export const CHART_LOADED_FRAME_CLASS =
  "relative flex min-h-[32rem] w-full flex-1 flex-col max-sm:contents"
/** The plot inside that box, which takes the frame's row on a phone. */
export const CHART_PLOT_CLASS = `relative min-h-0 flex-1 ${PHONE_PLOT_CLASS}`

/**
 * Every chart's toolbar, above the plot rather than over it, since the plot's corners are
 * where points land. From `sm` up it is one row: the chart's controls on the left, Import and
 * Share on the right. On a phone the views lead the toolbar's row and the actions go last on
 * the page.
 */
export const CHART_TOOLBAR_CLASS =
  "flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 pb-2 max-sm:contents"
/**
 * The chart's views on a phone, at the start of the row the Axes button ends. Zoomed in far
 * enough, the row can't hold them all, so they scroll rather than run under that button.
 */
const PHONE_VIEWS_CLASS =
  "max-sm:col-start-1 max-sm:row-start-2 max-sm:flex-nowrap max-[18rem]:no-scrollbar max-[18rem]:overflow-x-auto"
export const CHART_TOOLBAR_CONTROLS_CLASS = `flex flex-wrap items-center gap-2 ${PHONE_VIEWS_CLASS}`
export const CHART_TOOLBAR_ACTIONS_CLASS =
  "ml-auto flex flex-wrap items-center justify-end gap-2 max-sm:col-span-2 max-sm:row-start-6 max-sm:ml-0 max-sm:justify-center"
/**
 * A toolbar with something between its two groups, such as the 2D chart's view switch, splits
 * into three columns from `sm` up so the middle stays centred whatever the sides hold.
 */
export const CHART_TOOLBAR_SPLIT_CLASS = "sm:grid sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]"
export const CHART_TOOLBAR_MIDDLE_CLASS = `flex justify-center max-sm:justify-start ${PHONE_VIEWS_CLASS}`
/**
 * Grey and bare at rest, as a toolbar toggle is when off; hover and an open menu take the fill
 * and full ink a toggle has when on. A toggle has no border, so neither does this, and its icon
 * is the height of their swatches. The hover fill is `!` so it also beats the ghost variant's
 * dark-only one.
 */
export const CHART_TOOLBAR_BUTTON_CLASS =
  "max-sm:px-3 max-[22.5rem]:px-2 text-muted-foreground hover:bg-foreground/12! hover:text-foreground aria-expanded:bg-foreground/12 aria-expanded:text-foreground gap-1.5 border-0 [&_svg]:size-3.5!"
export const TABLE_WIDTH_CLASS = "w-full min-w-[52rem]"
/**
 * Every leaderboard cell, heading row included, shared with its skeleton so the loading
 * frame never jumps. A 44px row on both pointers, which also clears a heading's sort button
 * at its touch size.
 */
export const TABLE_CELL_CLASS = "h-11 px-3"

/**
 * The page's column: its width and its gutters. The app bar and every page share it, so
 * the wordmark's left edge lines up with the content below it at every width. It stops at
 * 1920px: past that a full-width plot turns into a strip (over 3:1 on an ultrawide), and the
 * chart's own text, drawn at a fixed size, gets lost in it.
 */
export const PAGE_COLUMN_CLASS = "mx-auto w-full max-w-[120rem] px-4 sm:px-6 2xl:px-10"

/**
 * A page that fills the viewport below the app bar as a column, so its last block takes the
 * rest. The footer starts below the fold, a scroll away.
 */
export const PAGE_FILL_CLASS = "flex min-h-[calc(100svh-var(--header-height))] flex-col"

/**
 * A link in the footer, a fainter grey than the app bar's until hovered, so the footer stays
 * quiet. On a phone it is the height of a touch target.
 */
export const FOOTER_LINK_CLASS =
  "text-muted-foreground/85 hover:text-foreground gap-1.5 [&_svg]:size-3.5!"

/**
 * A checkable row in a list: the model checklist and the settings' provider list are the
 * same control, so they share one height and one text step.
 */
export const CHECK_ROW_CLASS =
  "hover:bg-muted min-h-control-md text-control flex cursor-pointer items-center gap-2 rounded-md px-1.5"
