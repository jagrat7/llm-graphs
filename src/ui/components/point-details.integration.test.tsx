// @vitest-environment jsdom
import { fc, it } from "@fast-check/vitest"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect } from "vitest"

import type { Model } from "#/ui/lib/model-view"

import { ProvidersService } from "#/server/services/providers"
import { PointDetails } from "#/ui/components/point-details"
import { buildPlotData } from "#/ui/lib/comparison-plot-data"
import { metricRecord } from "#/ui/lib/metrics"
import { providersInfoQueryOptions } from "#/ui/lib/use-providers-info"

afterEach(cleanup)

type Dates = { score?: string; costPerTask?: string }

function renderCard(updated: Dates, examples?: number) {
  const model: Model = {
    ...metricRecord<number | null>(() => null),
    model: "alpha",
    displayName: "Alpha",
    vendor: "alpha",
    releaseDate: null,
    chartColor: "oklch(0.62 0.15 339)",
    logoUrl: null,
    mode: "on",
    level: "high",
    effort: "high",
    effortOrder: 3,
    score: 60,
    costPerTask: 6,
    sources: {
      ...metricRecord<Model["sources"]["score"]>(() => null),
      score: "terminalBench",
      costPerTask: "terminalBench",
    },
    measurements: {
      score: { label: "Pass rate", updatedAt: updated.score && `${updated.score}T00:00:00Z` },
      costPerTask: {
        label: "Cost",
        updatedAt: updated.costPerTask && `${updated.costPerTask}T00:00:00Z`,
      },
    },
  }
  const data = buildPlotData([model], { x: "cost", y: "score" })
  const client = new QueryClient()
  client.setQueryData(providersInfoQueryOptions.queryKey, ProvidersService.info())

  const card = (
    <PointDetails
      axes={data.axes}
      metrics={data.metrics}
      point={data.points[0]}
      examples={examples}
    />
  )
  const router = createRouter({
    routeTree: createRootRoute({ component: () => card }),
    history: createMemoryHistory(),
  })

  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

const date = fc.option(fc.constantFrom("2026-09-12", "2026-10-01", "2025-12-31"), {
  nil: undefined,
})

describe("point details", () => {
  it.prop([fc.record({ score: date, costPerTask: date })], {
    numRuns: 20,
    // A dated score beside an undated cost once put the score's date on the whole card.
    examples: [[{ score: "2026-10-01", costPerTask: undefined }]],
  })(
    "states a date once when every row shares it, and otherwise under each dated row alone",
    async (dates) => {
      cleanup()
      renderCard(dates)
      await screen.findByText("Alpha")

      const lines = screen.queryAllByText(/^Updated /)
      const shared = dates.score != null && dates.score === dates.costPerTask

      if (shared) {
        expect(lines.map((line) => [line.textContent, line.closest("dl")])).toEqual([
          [`Updated ${dates.score}`, null],
        ])
        return
      }

      // Each row's term starts with its axis: X is the cost, Y the score.
      const rows = lines.map((line) => [
        line.closest("dl") == null
          ? null
          : line.parentElement?.querySelector("dt")?.textContent?.[0],
        line.textContent,
      ])
      expect(rows).toEqual([
        ...(dates.costPerTask == null ? [] : [["X", `Updated ${dates.costPerTask}`]]),
        ...(dates.score == null ? [] : [["Y", `Updated ${dates.score}`]]),
      ])
    },
  )

  it.prop([fc.option(fc.nat({ max: 5000 }), { nil: undefined })], { numRuns: 20 })(
    "leads to the model's examples, counted in words, only when it has posts",
    async (examples) => {
      cleanup()
      renderCard({}, examples)
      await screen.findByText("Alpha")

      const link = screen.queryByRole("link")

      if (examples == null || examples === 0) {
        expect(link).toBeNull()
        return
      }

      const target = new URL(link!.getAttribute("href")!, "http://localhost")

      expect(link!.textContent).toBe(`${examples} ${examples === 1 ? "example" : "examples"}`)
      expect(target.pathname).toBe("/examples")
      expect(JSON.parse(target.searchParams.get("models")!)).toEqual(["alpha"])
    },
  )
})
