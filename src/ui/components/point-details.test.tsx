// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"

import type { Model } from "#/ui/lib/model-view"

import { ProvidersService } from "#/server/services/providers"
import { PointDetails } from "#/ui/components/point-details"
import { buildPlotData } from "#/ui/lib/comparison-plot-data"
import { metricRecord } from "#/ui/lib/metrics"
import { providersInfoQueryOptions } from "#/ui/lib/use-providers-info"

afterEach(cleanup)

function renderCard(updated: { score?: string; costPerTask?: string }, examples?: number) {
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
      score: "deepswe",
      costPerTask: "deepswe",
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

describe("point details", () => {
  it("states a date every measurement shares once, not under each row", async () => {
    renderCard({ score: "2026-10-01", costPerTask: "2026-10-01" })

    expect(await screen.findAllByText(/^Updated /)).toHaveLength(1)
    expect(screen.getByText("Updated 2026-10-01")).toBeTruthy()
  })

  it("keeps each row's date when they differ", async () => {
    renderCard({ score: "2026-10-01", costPerTask: "2026-09-12" })

    expect((await screen.findAllByText(/^Updated /)).map((node) => node.textContent)).toEqual([
      "Updated 2026-09-12",
      "Updated 2026-10-01",
    ])
  })

  it("keeps a date under its own row when another row has none", async () => {
    renderCard({ score: "2026-10-01" })

    const [updated] = await screen.findAllByText(/^Updated /)

    expect(screen.getAllByText(/^Updated /)).toHaveLength(1)
    // Inside the score row, not a card-wide footer that would also seem to date the cost.
    expect(updated.closest("dl")).not.toBeNull()
    expect(updated.closest("div")?.textContent).toContain("Score")
  })

  it("leads to the model's examples when it has posts", async () => {
    renderCard({}, 12)

    const link = await screen.findByRole("link", { name: "12 examples" })
    const target = new URL(link.getAttribute("href")!, "http://localhost")

    expect(target.pathname).toBe("/examples")
    expect(JSON.parse(target.searchParams.get("models")!)).toEqual(["alpha"])
  })

  it("names a single post in the singular", async () => {
    renderCard({}, 1)

    expect(await screen.findByRole("link", { name: "1 example" })).toBeTruthy()
  })

  it("has no examples row for a model without posts", async () => {
    renderCard({ score: "2026-10-01" })

    await screen.findByText("Updated 2026-10-01")
    expect(screen.queryByRole("link")).toBeNull()
  })
})
