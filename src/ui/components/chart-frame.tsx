import { RiChatQuoteLine } from "@remixicon/react"
import { createChartRuntime } from "@tanstack/charts"
import { renderChartSvg } from "@tanstack/charts/svg"
import { Chart } from "@tanstack/charts/react/tooltip"
import { Link } from "@tanstack/react-router"
import { use, useEffect, useId, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"

import type { ChartSize, ChartTextMeasurer, DomChartDefinition } from "@tanstack/charts"
import type { ReactNode } from "react"
import type { ProviderName } from "#/server/api"
import type { ChartExamples } from "#/ui/lib/examples"
import type { PlotData, PlotPoint } from "#/ui/lib/comparison-plot-data"

import { ChartControlsSlot } from "#/ui/components/axes-sheet"
import { ChartImportButton } from "#/ui/components/chart-import-button"
import { ChartShareMenu } from "#/ui/components/chart-share-menu"
import { PointDetails } from "#/ui/components/point-details"
import { buttonVariants } from "#/ui/components/ui/button"
import { CHART_EXPORT_DEFS_ATTRIBUTE, SHARE_PLOT_SIZE, svgPlotImage } from "#/ui/lib/chart-image"
import { CHART_TOOLTIP_CARD_CLASS, CHART_TOOLTIP_WIDTH } from "#/ui/lib/chart-styles"
import { useChartTextMeasurer } from "#/ui/lib/chart-text"
import { createCardBridge } from "#/ui/lib/chart-card-bridge"
import { focusedPoint } from "#/ui/lib/chart-tooltip"
import {
  CHART_LOADED_FRAME_CLASS,
  CHART_PLOT_CLASS,
  CHART_TOOLBAR_BUTTON_CLASS,
  CHART_TOOLBAR_CLASS,
  CHART_TOOLBAR_ACTIONS_CLASS,
  CHART_TOOLBAR_CONTROLS_CLASS,
  CHART_TOOLBAR_MIDDLE_CLASS,
  CHART_TOOLBAR_SPLIT_CLASS,
} from "#/ui/lib/layout-styles"
import { useReducedMotion } from "#/ui/lib/use-reduced-motion"
import { cn } from "#/ui/lib/utils"

/**
 * Vendor logos are drawn as model-coloured rects masked by the logo, so they read in
 * the model's colour on either theme. The library's scene has no image primitive, so
 * the masks live here and each logo's rect picks its mask up through a class.
 */
function LogoMasks({ logoClass }: { logoClass: Map<string, string> }) {
  if (logoClass.size === 0) return null

  const entries = Array.from(logoClass)

  return (
    // Image export copies these into the chart's own SVG, which has no other way to reach them.
    <svg
      aria-hidden="true"
      width="0"
      height="0"
      className="absolute"
      {...{ [CHART_EXPORT_DEFS_ATTRIBUTE]: "" }}
    >
      <defs>
        {entries.map(([url, className]) => (
          // Alpha, not luminance: the logo is a dark shape on a transparent field.
          <mask
            key={className}
            id={`${className}-mask`}
            maskContentUnits="objectBoundingBox"
            style={{ maskType: "alpha" }}
          >
            <image href={url} width={1} height={1} preserveAspectRatio="xMidYMid meet" />
          </mask>
        ))}
      </defs>
      <style>
        {entries.map(([, className]) => `.${className}{mask:url(#${className}-mask)}`).join("")}
      </style>
    </svg>
  )
}

/** One mask class per vendor logo, shared by every point of that vendor. */
export function useLogoClass(data: PlotData) {
  const logoPrefix = `chart-logo-${useId().replaceAll(/[^a-zA-Z0-9]/g, "")}`

  return useMemo(() => {
    const urls = new Set(data.points.flatMap((point) => (point.logoUrl ? [point.logoUrl] : [])))

    return new Map(Array.from(urls, (url, index) => [url, `${logoPrefix}-${index}`]))
  }, [data, logoPrefix])
}

/**
 * The chart's own keydown listener, native on its container, takes Enter as "toggle the pin"
 * and prevents its default even when it comes from a link in the pinned card (its click
 * listener does skip the card), so Enter on the card's link would never follow it.
 */
function keepEnterInCard(card: HTMLDivElement) {
  card.addEventListener("keydown", stopEnter)

  return () => card.removeEventListener("keydown", stopEnter)
}

function stopEnter(event: KeyboardEvent) {
  if (event.key === "Enter") event.stopPropagation()
}

/**
 * The plot laid out afresh at the shared image's size rather than the screen's. It is
 * mounted out of sight inside the frame for the moment it takes to draw, so the page's
 * styles, fonts and logo masks reach it as they reach the chart on screen.
 */
async function sharePlotImage(
  frame: HTMLElement,
  definition: DomChartDefinition<PlotPoint>,
  size: ChartSize,
  measureText: ChartTextMeasurer | undefined,
  scale: number,
) {
  const scene = createChartRuntime().render(definition, size, {
    measureText,
    typography: { fontFamily: getComputedStyle(frame).fontFamily },
  })
  const stage = document.createElement("div")

  stage.setAttribute("aria-hidden", "true")
  Object.assign(stage.style, {
    position: "fixed",
    left: "-100000px",
    top: "0",
    width: `${size.width}px`,
    height: `${size.height}px`,
    pointerEvents: "none",
  })
  stage.innerHTML = renderChartSvg(scene, { ariaLabel: "", tabIndex: -1 })
  frame.append(stage)

  try {
    return await svgPlotImage(frame, scale, stage.querySelector("svg"))
  } finally {
    stage.remove()
  }
}

/** What a 2D view hands the frame to draw, describe and share. */
export type FramePlot = {
  definition: DomChartDefinition<PlotPoint>
  label: string
  description: string
  /** A width the plot keeps on a narrow screen, which then scrolls sideways to reach it. */
  minWidth?: number
  /** The key of a series to scroll to when a narrow screen has it out of sight. */
  reveal?: string
}

/** What every 2D view takes from the page and passes on to its frame. */
export type ChartViewProps = {
  data: PlotData
  sources: Record<"x" | "y", ProviderName | null>
  /** Model id to emphasise, already checked to be on the chart. */
  highlight: string | null
  /** The page's link to this exact comparison, for the share menu. */
  getShareLink?: () => string
  examples?: ChartExamples
  /** The switch to another kind of graph, centred in the toolbar. */
  viewSwitch?: ReactNode
}

/**
 * Everything a 2D view draws around its plot: the toolbar with the view's controls on one
 * side and examples, import and share on the other, the view switch between them, the plot
 * itself, and the card a point opens.
 */
export function ChartFrame({
  data,
  sources,
  getShareLink,
  examples,
  logoClass,
  controls,
  viewSwitch,
  plot,
}: Omit<ChartViewProps, "highlight"> & {
  logoClass: Map<string, string>
  /**
   * The view's own toolbar controls, such as its log switches. A phone's toolbar has no room for
   * them, so there the Axes sheet shows them while it is open.
   */
  controls?: ReactNode
  plot: FramePlot
}) {
  const frameRef = useRef<HTMLDivElement>(null)
  const [{ attachPlot, attachCard }] = useState(createCardBridge)
  const measureText = useChartTextMeasurer()
  const { definition, minWidth, reveal } = plot
  const controlsSlot = use(ChartControlsSlot)
  const reduceMotion = useReducedMotion()

  useEffect(() => {
    const scroll = frameRef.current?.querySelector<HTMLElement>("[data-slot=chart-scroll]")
    if (!scroll || reveal == null) return

    // A long name takes two lines, each its own element and as wide as its words.
    const lines = Array.from(
      scroll.querySelectorAll(`[data-ts-key*=":${CSS.escape(reveal)}:name:"]`),
      (line) => line.getBoundingClientRect(),
    )
    if (lines.length === 0) return

    const left = Math.min(...lines.map((line) => line.left))
    const right = Math.max(...lines.map((line) => line.right))
    const view = scroll.getBoundingClientRect()
    if (left >= view.left && right <= view.right) return
    scroll.scrollBy({
      left: (left + right - view.left - view.right) / 2,
      behavior: reduceMotion ? "auto" : "smooth",
    })
  }, [reveal, reduceMotion])

  return (
    <div ref={frameRef} className={CHART_LOADED_FRAME_CLASS} data-chart-frame="loaded">
      <LogoMasks logoClass={logoClass} />
      <div className={cn(CHART_TOOLBAR_CLASS, viewSwitch != null && CHART_TOOLBAR_SPLIT_CLASS)}>
        <div
          data-slot="chart-controls"
          className={cn(CHART_TOOLBAR_CONTROLS_CLASS, "max-sm:hidden")}
        >
          {controls}
        </div>
        {controlsSlot ? createPortal(controls, controlsSlot) : null}
        {viewSwitch != null ? <div className={CHART_TOOLBAR_MIDDLE_CLASS}>{viewSwitch}</div> : null}
        <div className={CHART_TOOLBAR_ACTIONS_CLASS}>
          {examples ? (
            <Link
              to="/examples"
              search={examples.search}
              aria-label="Examples of these models"
              className={cn(
                buttonVariants({ variant: "ghost", size: "sm" }),
                CHART_TOOLBAR_BUTTON_CLASS,
              )}
            >
              <RiChatQuoteLine aria-hidden="true" />
              Examples
            </Link>
          ) : null}
          <ChartImportButton />
          <ChartShareMenu
            data={data}
            sources={sources}
            getLink={getShareLink}
            renderPlot={(scale) => {
              if (!frameRef.current) throw new Error("Chart is not mounted")

              // A plot with a minimum width keeps it in the image, as it does on screen.
              const width = Math.max(SHARE_PLOT_SIZE.width, minWidth ?? 0)

              return sharePlotImage(
                frameRef.current,
                definition,
                { width, height: SHARE_PLOT_SIZE.height },
                measureText,
                scale,
              )
            }}
          />
        </div>
      </div>
      {/* The plot fills a layer over its box rather than sizing by percentage: the box's
          height comes from the page's flex column, which a percentage can't resolve against.
          A minimum width makes the layer scroll sideways on a narrow screen rather than
          squeezing the plot. */}
      <div data-slot="chart-plot" className={CHART_PLOT_CLASS}>
        <div
          ref={attachPlot}
          data-slot="chart-scroll"
          className={`absolute inset-0 ${minWidth == null ? "" : "overflow-x-auto overflow-y-hidden"}`}
        >
          <Chart
            definition={definition}
            ariaLabel={plot.label}
            ariaDescription={plot.description}
            initialWidth={1200}
            measureText={measureText}
            style={{ height: "100%", minWidth }}
            // A custom body drops the library's card chrome, so the card brings its own.
            renderTooltipBody={({ points, primaryPoint }) => {
              const point = focusedPoint(points, primaryPoint)

              return point ? (
                <div
                  ref={(card: HTMLDivElement) => {
                    const releaseEnter = keepEnterInCard(card)
                    const detach = attachCard(card)

                    return () => {
                      releaseEnter()
                      detach()
                    }
                  }}
                  className={CHART_TOOLTIP_CARD_CLASS}
                  style={{ width: CHART_TOOLTIP_WIDTH }}
                >
                  <PointDetails
                    axes={data.axes}
                    metrics={data.metrics}
                    point={point}
                    examples={examples?.countByModel.get(point.model.model)}
                  />
                </div>
              ) : null
            }}
          />
        </div>
      </div>
    </div>
  )
}
