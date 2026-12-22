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
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeAll, describe, expect, vi } from "vitest"

import type { CategoryKey } from "#/ui/lib/category-graphs"

import { ProvidersService } from "#/server/services/providers"
import { CategoryTabs } from "#/ui/components/category-tabs"
import { CATEGORY_GRAPHS, categoryGraphSearch, parseCategoryList } from "#/ui/lib/category-graphs"
import { providersInfoQueryOptions } from "#/ui/lib/use-providers-info"

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

afterEach(() => {
  cleanup()
  localStorage.clear()
})

const info = ProvidersService.info()

function listParam(list: ReadonlyArray<CategoryKey>) {
  return encodeURIComponent(JSON.stringify(list))
}

/** The chips a URL names, as the pages read them. */
function chipsIn(url: URL) {
  const raw = url.searchParams.get("category")
  if (raw == null) return undefined
  try {
    return parseCategoryList(JSON.parse(raw))
  } catch {
    return parseCategoryList(raw)
  }
}

function renderTabs(
  target: "graph" | "examples",
  path: string,
  open: (search: Record<string, unknown>) => ReadonlyArray<CategoryKey>,
  only?: ReadonlyArray<CategoryKey>,
  current?: CategoryKey | null,
) {
  const client = new QueryClient()
  client.setQueryData(providersInfoQueryOptions.queryKey, info)
  const root = createRootRoute()
  const page = createRoute({
    getParentRoute: () => root,
    path: target === "graph" ? "/" : "/examples",
    component: function Page() {
      return (
        <CategoryTabs target={target} open={open(page.useSearch())} current={current} only={only} />
      )
    },
  })
  const router = createRouter({
    routeTree: root.addChildren([page]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )

  return router
}

const KEYS = CATEGORY_GRAPHS.map((graph) => graph.key)
const chipFor = (key: CategoryKey) =>
  document.querySelector<HTMLElement>(`[data-category="${key}"]`)!
const examplesOpen = (search: Record<string, unknown>) => parseCategoryList(search.category) ?? []

describe("category tabs on the examples page", () => {
  it.prop(
    [
      fc
        .subarray(KEYS, { minLength: 1 })
        .chain((only) => fc.tuple(fc.constant(only), fc.uniqueArray(fc.constantFrom(...only)))),
    ],
    { numRuns: 15 },
  )(
    "offers just the given subjects, a click opening one alone and closing an open one",
    async ([only, open]) => {
      cleanup()
      const query = open.length === 0 ? "" : `&category=${listParam(open)}`
      renderTabs("examples", `/examples?sort=new${query}`, examplesOpen, only)

      const chips = await screen.findAllByRole("link")
      const graphs = CATEGORY_GRAPHS.filter((graph) => only.includes(graph.key))

      expect(chips.map((chip) => chip.textContent)).toEqual(graphs.map((graph) => graph.label))
      expect(screen.queryByText("soon")).toBeNull()

      for (const [index, chip] of chips.entries()) {
        const key = graphs[index].key
        const target = new URL(chip.getAttribute("href")!, "http://localhost")
        const isOpen = open.includes(key)
        const rest = open.filter((each) => each !== key)

        expect(target.pathname).toBe("/examples")
        expect(target.searchParams.get("sort")).toBe("new")
        expect(chipsIn(target)).toEqual(isOpen ? (rest.length > 0 ? rest : undefined) : [key])
        expect(chip.hasAttribute("data-open")).toBe(isOpen)
        // An open chip carries a close mark after its subject's own.
        expect(chip.querySelectorAll("svg")).toHaveLength(isOpen ? 2 : 1)
      }
    },
  )

  it.prop([fc.uniqueArray(fc.constantFrom(...KEYS), { minLength: 1 })], { numRuns: 10 })(
    "adds each chip Shift-clicked after the open ones",
    async (picks) => {
      cleanup()
      const router = renderTabs("examples", "/examples", examplesOpen)
      await screen.findAllByRole("link")

      for (const key of picks) {
        const chip = document.querySelector<HTMLElement>(`[data-category="${key}"]`)!
        await act(async () => {
          fireEvent.click(chip, { shiftKey: true })
        })
      }

      expect(
        parseCategoryList((router.state.location.search as Record<string, unknown>).category),
      ).toEqual(picks)
      expect(screen.getByRole("status").textContent).toBe("")
    },
  )

  it.prop(
    [fc.uniqueArray(fc.constantFrom(...KEYS), { minLength: 1, maxLength: 5 }), fc.boolean()],
    { numRuns: 14 },
  )(
    "hints at Shift only after three quick plain picks, each replacing the last, and never on touch",
    async (picks, touch) => {
      cleanup()
      const router = renderTabs("examples", "/examples", examplesOpen)
      await screen.findAllByRole("link")

      for (const key of picks) {
        await act(async () => {
          // Safari's click doesn't say what pressed it; only the press before it does.
          fireEvent.pointerDown(chipFor(key), { pointerType: touch ? "touch" : "mouse" })
          fireEvent.click(chipFor(key))
        })
      }

      expect(
        parseCategoryList((router.state.location.search as Record<string, unknown>).category),
      ).toEqual([picks.at(-1)])
      expect(screen.getByRole("status").textContent?.includes("Shift")).toBe(
        !touch && picks.length >= 3,
      )
    },
  )

  it("never hints again once the reader closes it", async () => {
    renderTabs("examples", "/examples", examplesOpen)
    await screen.findAllByRole("link")
    const run = ["coding", "image", "video"] as const
    for (const key of run) {
      await act(async () => {
        fireEvent.click(chipFor(key))
      })
    }
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Don't show this again" }))
    })
    expect(screen.getByRole("status").textContent).toBe("")

    cleanup()
    renderTabs("examples", "/examples", examplesOpen)
    await screen.findAllByRole("link")
    for (const key of [...run, ...run]) {
      await act(async () => {
        fireEvent.click(chipFor(key))
      })
    }
    expect(screen.getByRole("status").textContent).toBe("")
  })

  it("lets the hint go by itself while the row stays", async () => {
    renderTabs("examples", "/examples", examplesOpen)
    await screen.findAllByRole("link")
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    try {
      for (const key of ["coding", "image", "video"] as const) {
        await act(async () => {
          fireEvent.click(chipFor(key))
        })
      }
      expect(screen.getByRole("status").textContent).toContain("Shift")

      await act(async () => {
        vi.advanceTimersByTime(5000)
      })
      expect(screen.getByRole("status").textContent).toBe("")
      expect(screen.getAllByRole("link").length).toBeGreaterThan(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

const DRAWN = CATEGORY_GRAPHS.filter((graph) => categoryGraphSearch(graph, info) != null).map(
  (graph) => graph.key,
)

describe("category tabs on the graphs page", () => {
  it.prop([fc.uniqueArray(fc.constantFrom(...DRAWN), { minLength: 1 })], { numRuns: 15 })(
    "moves the chart to the last chip left open, and keeps it while its own chip stays",
    async (open) => {
      cleanup()
      const shown = open.at(-1)!
      renderTabs("graph", `/?x=cost&category=${listParam(open)}`, () => open)
      await screen.findAllByRole("link")

      for (const key of open) {
        const chip = document.querySelector<HTMLElement>(`[data-category="${key}"]`)!
        const target = new URL(chip.getAttribute("href")!, "http://localhost")
        const rest = open.filter((each) => each !== key)
        const next = rest.at(-1)
        const graph = CATEGORY_GRAPHS.find((each) => each.key === next)
        const moved = key === shown && graph != null

        expect(chip.getAttribute("aria-current")).toBe(key === shown ? "page" : "true")
        // Closing the last chip keeps the chart and opens none; one chip left is the chart's own.
        expect(chipsIn(target)).toEqual(rest.length === 1 ? undefined : rest)
        expect(target.searchParams.get("y")).toBe(
          moved ? categoryGraphSearch(graph, info)!.y : null,
        )
      }
    },
  )

  it.prop(
    [fc.uniqueArray(fc.constantFrom(...DRAWN), { minLength: 2 }), fc.constantFrom(...DRAWN)],
    {
      numRuns: 10,
    },
  )(
    "keeps the listed chips open on a chart no chip describes, and Shift adds to them",
    async (listed, extra) => {
      cleanup()
      const router = renderTabs(
        "graph",
        `/?x=score&y=cost&category=${listParam(listed)}`,
        (search) => parseCategoryList(search.category) ?? [],
        undefined,
        null,
      )
      await screen.findAllByRole("link")

      expect(document.querySelector('[aria-current="page"]')).toBeNull()
      expect(
        Array.from(document.querySelectorAll("[data-open]"), (chip) =>
          chip.getAttribute("data-category"),
        ),
      ).toEqual(CATEGORY_GRAPHS.map((graph) => graph.key).filter((key) => listed.includes(key)))

      const chip = document.querySelector<HTMLElement>(`[data-category="${extra}"]`)!
      await act(async () => {
        fireEvent.click(chip, { shiftKey: true })
      })
      const after = parseCategoryList(
        (router.state.location.search as Record<string, unknown>).category,
      )
      const next = listed.includes(extra)
        ? listed.filter((key) => key !== extra)
        : [...listed, extra]
      // One chip left is the chart's own, which the link names by its axes alone.
      expect(after).toEqual(next.length === 1 ? undefined : next)
    },
  )
})
