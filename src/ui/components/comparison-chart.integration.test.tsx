// @vitest-environment jsdom
import { fc, it } from "@fast-check/vitest"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, render } from "@testing-library/react"
import { useState, type ComponentProps } from "react"
import { afterEach, beforeAll, describe, expect, vi } from "vitest"

import type { Model } from "#/ui/lib/model-view"

import { ProvidersService } from "#/server/services/providers"
import { ComparisonChart } from "#/ui/components/comparison-chart"
import { CHART_TOOLTIP_CARD_CLASS, CHART_TOOLTIP_WIDTH } from "#/ui/lib/chart-styles"
import { metricRecord } from "#/ui/lib/metrics"
import { providersInfoQueryOptions } from "#/ui/lib/use-providers-info"

type ChartProps = ComponentProps<typeof ComparisonChart>

/** Keeps the reader's pick of view and frontier the way the page does, in place of the link. */
function ChartWithView({
  view: linked,
  onViewChange,
  ...props
}: Omit<ChartProps, "onViewChange" | "frontier" | "onFrontierChange"> & {
  onViewChange?: ChartProps["onViewChange"]
}) {
  const [view, setView] = useState(linked)
  const [frontier, setFrontier] = useState(false)

  return (
    <ComparisonChart
      {...props}
      view={view}
      onViewChange={(next) => {
        setView(next)
        onViewChange?.(next)
      }}
      frontier={frontier}
      onFrontierChange={setFrontier}
    />
  )
}

function makeModel({
  model,
  effort = "default",
  effortOrder = 0,
  score = 50,
  costPerTask = 10,
  configuration,
}: Partial<Model> & { model: string }): Model {
  return {
    ...metricRecord<number | null>(() => null),
    model,
    displayName: model[0].toUpperCase() + model.slice(1),
    vendor: model,
    releaseDate: null,
    chartColor: "oklch(0.62 0.15 339)",
    logoUrl: null,
    mode: effort === "default" ? "unknown" : "on",
    level: effort === "default" ? "unknown" : effort,
    effort,
    effortOrder,
    score,
    costPerTask,
    configuration,
    sources: {
      ...metricRecord<Model["sources"]["score"]>(() => null),
      score: "terminalBench",
      costPerTask: "terminalBench",
    },
  }
}

const models = [
  makeModel({ model: "alpha", effort: "low", effortOrder: 1, score: 40, costPerTask: 2 }),
  makeModel({ model: "alpha", effort: "high", effortOrder: 3, score: 60, costPerTask: 6 }),
  makeModel({ model: "beta", score: 52, costPerTask: 12 }),
]

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  if (!("CSSFontFaceRule" in globalThis)) vi.stubGlobal("CSSFontFaceRule", class extends CSSRule {})
  // A reader who asks for less motion gets focus states without their tween, so the tests read
  // each state as soon as it is set rather than waiting the tween out.
  window.matchMedia ??= (media: string) => ({
    media,
    matches: media === "(prefers-reduced-motion: reduce)",
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })
})

afterEach(cleanup)

function renderChart(
  chartModels: Array<Model>,
  highlight: string | null = null,
  view?: ChartProps["view"],
) {
  const client = new QueryClient()
  client.setQueryData(providersInfoQueryOptions.queryKey, ProvidersService.info())
  const priced = chartModels.some((model) => model.costPerMTokens != null)

  return render(
    <QueryClientProvider client={client}>
      <ChartWithView
        models={chartModels}
        sources={{ x: priced ? "artificialAnalysis" : "terminalBench", y: "terminalBench" }}
        xMetric={priced ? "price" : "cost"}
        yMetric="score"
        highlight={highlight}
        view={view}
        logMetrics={[]}
        onLogMetricChange={() => {}}
      />
    </QueryClientProvider>,
  )
}

/** Keyboard focus walks points in pixel order. */
async function focusPoint(svg: SVGSVGElement, steps: number) {
  await act(async () => svg.focus())
  for (let step = 0; step < steps; step += 1) {
    await act(async () => {
      svg.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }))
    })
  }
}

function marker(container: HTMLElement, id: string) {
  const node = container.querySelector(`[data-ts-key="model-runs-3:${id}"]`)

  expect(node).not.toBeNull()

  return node!
}

/** A marker's or label's model, from its key: `model-runs-3:alpha-on-high` is alpha's. */
const modelOf = (node: Element) => node.getAttribute("data-ts-key")!.split(":")[1].split("-")[0]

const opacityOf = (node: Element) => Number(node.getAttribute("opacity") ?? 1)

describe("comparison chart", () => {
  // A higher effort scores and costs more, so no model's efforts stack on the scatter.
  const runs = fc
    .tuple(
      fc.integer({ min: 1, max: 60 }),
      fc.double({ min: 0.5, max: 25, noNaN: true }),
      fc.option(
        fc.tuple(fc.integer({ min: 1, max: 30 }), fc.double({ min: 0.5, max: 25, noNaN: true })),
      ),
    )
    .map(([score, costPerTask, step]) => [
      { effort: "low" as const, effortOrder: 1, score, costPerTask },
      ...(step == null
        ? []
        : [
            {
              effort: "high" as const,
              effortOrder: 3,
              score: score + step[0],
              costPerTask: costPerTask + step[1],
            },
          ]),
    ])
  const plotted = fc
    .uniqueArray(fc.constantFrom("alpha", "beta", "gamma", "delta"), { minLength: 1 })
    .chain((names) =>
      fc.tuple(
        fc
          .tuple(...names.map(() => runs))
          .map((efforts) =>
            names.flatMap((model, index) =>
              efforts[index].map((values) => makeModel({ model, ...values })),
            ),
          ),
        // A picked model can still be off the chart: "omega" never is on it.
        fc.option(fc.constantFrom(...names, "omega")),
      ),
    )

  it.prop([plotted], { numRuns: 10 })(
    "dims every other model while a plotted model's pill is highlighted, and nothing otherwise",
    ([chartModels, highlight]) => {
      cleanup()
      const { container } = renderChart(chartModels, highlight, "scatter")
      const lit = chartModels.some((model) => model.model === highlight) ? highlight : null
      const markers = [...container.querySelectorAll('circle[data-ts-key^="model-runs-3:"]')]

      expect(markers).toHaveLength(chartModels.length)
      for (const node of markers) {
        const model = modelOf(node)
        const opacity = opacityOf(node)

        if (lit == null || model === lit) expect(opacity, model).toBe(1)
        else expect(opacity, model).toBeLessThan(1)
      }
    },
  )

  it.prop([plotted, fc.nat()], { numRuns: 10 })(
    "guides the focused point to both axes and lets its model alone stand out, over any pill highlight",
    async ([chartModels, highlight], step) => {
      cleanup()
      const { container } = renderChart(chartModels, highlight, "scatter")
      const svg = container.querySelector<SVGSVGElement>("svg.ts-chart")!

      await focusPoint(svg, 1 + (step % chartModels.length))

      // Every point's pair is pre-rendered; focus only flips which pair is visible.
      const guides = [
        ...container.querySelectorAll('line[data-ts-key^="point-guides-1:"][visibility="visible"]'),
      ]
      const points = new Set(guides.map((line) => line.getAttribute("data-ts-key")!.split(":")[1]))

      expect(guides).toHaveLength(2)
      expect(points.size).toBe(1)

      const [id] = points
      const focused = marker(container, id)
      const [x, y] = [Number(focused.getAttribute("cx")), Number(focused.getAttribute("cy"))]
      const guide = (end: string) =>
        guides.find((line) => line.getAttribute("data-ts-key")!.endsWith(end))!

      expect(Number(guide("to-y-axis").getAttribute("x2"))).toBeCloseTo(x)
      expect(Number(guide("to-y-axis").getAttribute("y1"))).toBeCloseTo(y)
      expect(Number(guide("to-x-axis").getAttribute("x1"))).toBeCloseTo(x)
      expect(Number(guide("to-x-axis").getAttribute("y1"))).toBeCloseTo(y)

      const model = modelOf(focused)
      const marks = container.querySelectorAll(
        'circle[data-ts-key^="model-runs-3:"], [data-ts-key^="model-labels-4:"][data-ts-key$=":name"]',
      )
      for (const node of marks) {
        if (modelOf(node) === model) expect(opacityOf(node), model).toBe(1)
        else expect(opacityOf(node), modelOf(node)).toBeLessThan(1)
      }
    },
  )

  it.prop(
    [
      plotted.filter(
        ([chartModels]) =>
          new Set(chartModels.map((model) => model.model)).size === chartModels.length,
      ),
    ],
    { numRuns: 10 },
  )("opens on quadrants or bars when no model has more than one effort", ([chartModels]) => {
    cleanup()
    const { container } = renderChart(chartModels)
    const picked = container.querySelector('[aria-label="Chart view"] [aria-pressed="true"]')

    expect(["Bars", "Quadrant"]).toContain(picked?.getAttribute("aria-label"))
  })

  // Regression: d6a0047, the visible card showed another effort than the one announced.
  it("announces the focused effort with app formatting and shows the card", async () => {
    const { container } = renderChart(models)
    const svg = container.querySelector<SVGSVGElement>("svg.ts-chart")!

    await focusPoint(svg, 1)

    const tooltip = document.querySelector<HTMLElement>(".ts-chart-tooltip")!
    const announced = tooltip.getAttribute("aria-label") ?? tooltip.textContent ?? ""
    const card = tooltip.querySelector<HTMLElement>(".ts-chart-tooltip__body > div")

    expect(announced).toContain("Alpha [high]")
    expect(announced).toContain("$6")
    expect(announced).toContain("60%")
    expect(card?.className).toBe(CHART_TOOLTIP_CARD_CLASS)
    expect(card?.style.width).toBe(`${CHART_TOOLTIP_WIDTH}px`)
    // The visible card has to describe the same effort as the announcement, not just
    // the same model: alpha's low effort costs $2 and scores 40%.
    expect(card?.textContent).toContain("Alpha")
    expect(card?.textContent).toContain("high")
    expect(card?.textContent).toContain("$6")
    expect(card?.textContent).toContain("60%")
    expect(card?.textContent).not.toContain("$2")
  })
})

describe("stacked runs", () => {
  // Every effort of a model shares its token price, so each run stacks on one x value.
  const priced = [
    {
      ...makeModel({ model: "alpha", effort: "low", effortOrder: 1, score: 40 }),
      costPerMTokens: 4,
    },
    {
      ...makeModel({ model: "alpha", effort: "high", effortOrder: 3, score: 60 }),
      costPerMTokens: 4,
    },
    {
      ...makeModel({ model: "beta", effort: "low", effortOrder: 1, score: 30 }),
      costPerMTokens: 20,
    },
    {
      ...makeModel({ model: "beta", effort: "high", effortOrder: 3, score: 45 }),
      costPerMTokens: 20,
    },
  ].map((model) => ({
    ...model,
    sources: { ...model.sources, costPerMTokens: "artificialAnalysis" as const },
  }))

  // Regression: a32c447, a group's logo kept its opacity while another group's bar had focus.
  it("fades other groups' logos with their bars while a bar has focus", async () => {
    const logoUrl = "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'/%3E"
    const { container } = renderChart(priced.map((model) => ({ ...model, logoUrl })))
    const svg = container.querySelector<SVGSVGElement>("svg.ts-chart")!
    const logo = (model: string) => container.querySelector(`[data-ts-key$=":${model}:logo"]`)
    const opacity = (model: string) => Number(logo(model)?.getAttribute("opacity") ?? 1)

    expect(logo("alpha")).not.toBeNull()

    await focusPoint(svg, 1)

    expect(opacity("alpha")).toBe(1)
    expect(opacity("beta")).toBeLessThan(1)
    // The focused bar's outline stays on the bar.
    expect(logo("alpha")?.getAttribute("stroke")).toBeNull()
  })
})
