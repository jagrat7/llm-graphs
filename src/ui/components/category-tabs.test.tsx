// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { ProvidersService } from "#/server/services/providers"
import { CategoryTabs } from "#/ui/components/category-tabs"
import { providersInfoQueryOptions } from "#/ui/lib/use-providers-info"

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

afterEach(cleanup)

function renderExamplesTabs() {
  const client = new QueryClient()
  client.setQueryData(providersInfoQueryOptions.queryKey, ProvidersService.info())
  const root = createRootRoute()
  const examples = createRoute({
    getParentRoute: () => root,
    path: "/examples",
    component: () => <CategoryTabs target="examples" active="coding" only={["coding", "image"]} />,
  })
  const router = createRouter({
    routeTree: root.addChildren([examples]),
    history: createMemoryHistory({ initialEntries: ["/examples?category=coding"] }),
  })

  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

describe("category tabs on the examples page", () => {
  it("marks the open subject as a filter that a click lifts", async () => {
    renderExamplesTabs()

    const coding = await screen.findByRole("link", { name: "Coding" })
    const image = screen.getByRole("link", { name: "Image" })
    expect(coding.getAttribute("aria-current")).toBe("page")
    expect(coding.querySelectorAll("svg")).toHaveLength(2)
    expect(coding.getAttribute("href")).toBe("/examples")
    expect(image.querySelectorAll("svg")).toHaveLength(1)
  })
})
