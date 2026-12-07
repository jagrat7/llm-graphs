// @vitest-environment jsdom
import { fc, it } from "@fast-check/vitest"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeAll, describe, expect } from "vitest"

import type { CategoryKey } from "#/ui/lib/category-graphs"

import { ProvidersService } from "#/server/services/providers"
import { CategoryTabs } from "#/ui/components/category-tabs"
import { CATEGORY_GRAPHS } from "#/ui/lib/category-graphs"
import { providersInfoQueryOptions } from "#/ui/lib/use-providers-info"

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

afterEach(cleanup)

function renderExamplesTabs(only: ReadonlyArray<CategoryKey>, active: CategoryKey | null) {
  const client = new QueryClient()
  client.setQueryData(providersInfoQueryOptions.queryKey, ProvidersService.info())
  const root = createRootRoute()
  const examples = createRoute({
    getParentRoute: () => root,
    path: "/examples",
    component: () => <CategoryTabs target="examples" active={active} only={only} />,
  })
  const router = createRouter({
    routeTree: root.addChildren([examples]),
    history: createMemoryHistory({
      initialEntries: [`/examples?sort=new${active == null ? "" : `&category=${active}`}`],
    }),
  })

  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

const KEYS = CATEGORY_GRAPHS.map((graph) => graph.key)

describe("category tabs on the examples page", () => {
  it.prop(
    [
      fc
        .subarray(KEYS, { minLength: 1 })
        .chain((only) => fc.tuple(fc.constant(only), fc.option(fc.constantFrom(...only)))),
    ],
    { numRuns: 15 },
  )(
    "offers just the given subjects, each filtering the page, and the open one lifting its filter",
    async ([only, active]) => {
      cleanup()
      renderExamplesTabs(only, active)

      const chips = await screen.findAllByRole("link")
      const graphs = CATEGORY_GRAPHS.filter((graph) => only.includes(graph.key))

      expect(chips.map((chip) => chip.textContent)).toEqual(graphs.map((graph) => graph.label))
      expect(screen.queryByText("soon")).toBeNull()

      for (const [index, chip] of chips.entries()) {
        const key = graphs[index].key
        const target = new URL(chip.getAttribute("href")!, "http://localhost")
        const isOpen = key === active

        expect(target.pathname).toBe("/examples")
        expect(target.searchParams.get("sort")).toBe("new")
        expect(target.searchParams.get("category")).toBe(isOpen ? null : key)
        expect(chip.getAttribute("aria-current")).toBe(isOpen ? "page" : null)
        // The open chip carries a close mark after its subject's own.
        expect(chip.querySelectorAll("svg")).toHaveLength(isOpen ? 2 : 1)
      }
    },
  )
})
