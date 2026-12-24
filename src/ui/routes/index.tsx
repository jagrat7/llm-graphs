import type { QueryClient } from "@tanstack/react-query"
import type { ErrorInfo, ReactNode } from "react"

import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  ClientOnly,
  createFileRoute,
  defaultParseSearch,
  lazyRouteComponent,
  useHydrated,
  useRouter,
  useRouterState,
} from "@tanstack/react-router"
import { createIsomorphicFn } from "@tanstack/react-start"
import { Component, Suspense, useEffect, useMemo, useState } from "react"
// The browser parses search params with this, so it uses zod's tree-shakeable build.
import { z } from "zod/mini"

import type { AxisKey, AxisSetting } from "#/ui/components/axis-controls"
import type { MorphPhase } from "#/ui/components/comparison-chart-3d"
import type { Metric } from "#/ui/lib/metrics"
import type { ProviderName, ProvidersInfo } from "#/server/api"
import type { GraphSearch } from "#/ui/lib/graph-state"
import type { PickedModels } from "#/ui/lib/picked-models"
import type { ChartView } from "#/ui/lib/chart-views"
import type { ComparisonSettings } from "#/ui/lib/comparison-view"

import { AxesSheet, ChartControlsSlot } from "#/ui/components/axes-sheet"
import { AxisControls, AxisFields } from "#/ui/components/axis-controls"
import { CategoryTabs } from "#/ui/components/category-tabs"
import { ChartSkeleton } from "#/ui/components/chart-skeleton"
import { ComparisonChart } from "#/ui/components/comparison-chart"
import { DataError, DataState } from "#/ui/components/data-state"
import { ModelPicker } from "#/ui/components/model-picker"
import { PageShell } from "#/ui/components/page-shell"
import { CHART_FRAME_CLASS, GRAPHS_PAGE_CLASS, PAGE_FILL_CLASS } from "#/ui/lib/layout-styles"
import { CHART_VIEWS } from "#/ui/lib/chart-views"
import { isRatioMetric, METRICS, METRIC_CONFIG } from "#/ui/lib/metrics"
import {
  axisSettings,
  AXIS_SOURCE_KEY,
  unavailableMetrics,
  compatibleComparison,
  hasMeaningfulComparison,
  scoreSourceOf,
  shareSources,
  switchedGraph,
  upgradeLegacySearch,
} from "#/ui/lib/graph-state"
import {
  activeCategoryGraph,
  CATEGORY_GRAPHS,
  categoryGraphSearch,
  isCategoryKey,
  openGraphs,
  parseCategoryList,
  type CategoryKey,
} from "#/ui/lib/category-graphs"
import { buildPlotData, plotQuality } from "#/ui/lib/comparison-plot-data"
import { chartMarkdown, prefersMarkdown } from "#/ui/lib/chart-markdown"
import { chartExamples, examplesQuery, postsByModel } from "#/ui/lib/examples"
import { graphPinsQuery } from "#/ui/lib/graph-pins"
import { Alert, AlertTitle } from "#/ui/components/ui/alert"
import { Button } from "#/ui/components/ui/button"
import { comparisonModels, comparisonSlice, comparisonSources } from "#/ui/lib/comparison-view"
import { readPickedModels, savePickedModels, usePickedModels } from "#/ui/lib/picked-models"
import { readSavedGraphChoices, useGraphChoices } from "#/ui/lib/graph-choices"
import { useSettings } from "#/ui/lib/settings"
import { usePhone } from "#/ui/lib/device"
import { providersInfoQueryOptions, useProvidersInfo } from "#/ui/lib/use-providers-info"
import { api } from "#/server/api"
import { fetchWholeSnapshot, prefetchSnapshot, useModelSnapshot } from "#/ui/lib/model-snapshot"
import { rememberGraph } from "#/ui/lib/last-graph"
import { useMarkRouteHydrated } from "#/ui/lib/route-hydration"
import { useReducedMotion } from "#/ui/lib/use-reduced-motion"
import { cn } from "#/ui/lib/utils"

// three.js is the largest chunk in the app and only `?z=` needs it, so it loads on demand. A tab
// opened before a deploy asks for its own build's chunk, which the new deploy no longer serves;
// TanStack's loader then reloads the page once, onto the new build and still at `?z=`, where
// `React.lazy` would fail for good.
const ComparisonChart3D = lazyRouteComponent(
  () => import("#/ui/components/comparison-chart-3d"),
  "ComparisonChart3D",
)

/**
 * A 3D chart that still fails after that reload fails inside the chart frame. Without this the
 * error reaches the router's global boundary, which replaces the whole page, header and all.
 */
class ChartChunkErrorBoundary extends Component<
  {
    /** The chart's exit contract, which the fallback keeps in the chart's place. */
    phase: MorphPhase
    onExitComplete: () => void
    children: ReactNode
  },
  { failed: boolean }
> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Unable to load the 3D comparison chart", error, info.componentStack)
  }

  componentDidUpdate() {
    // Removing Z waits for the chart's exit animation, which a failed chart can't play, so the
    // fallback leaves at once rather than holding the page in 3D.
    if (this.state.failed && this.props.phase === "out") this.props.onExitComplete()
  }

  render() {
    if (!this.state.failed) return this.props.children

    // The failed chunk is cached for the life of the page, so only a reload asks for it again.
    return (
      <DataState className={CHART_FRAME_CLASS} title="The 3D chart could not load">
        <Button variant="outline" size="xl" onClick={() => window.location.reload()}>
          Reload page
        </Button>
      </DataState>
    )
  }
}

type ComparisonRequest = {
  info: ProvidersInfo
  search: GraphSearch
  picks: PickedModels
  settings: ComparisonSettings
}

/**
 * The server sends only what the first render draws and the snapshot's index, so the HTML stays
 * small; the browser fetches the parts the chart draws once it has hydrated. A browser
 * navigation, or a hover over its link, starts fetching the parts that chart draws but doesn't
 * wait: the page redraws from the new link at once and the chart shows its skeleton until they
 * arrive. Waiting would leave the old chart and pickers on screen under the new link for as long
 * as the download takes.
 */
const loadComparison = createIsomorphicFn()
  .server(
    async (_queryClient: QueryClient, { info, search, picks, settings }: ComparisonRequest) => {
      const [snapshot, index] = await Promise.all([
        api.models.snapshot(),
        api.models.snapshotIndex(),
      ])

      return { slice: comparisonSlice(snapshot, info, search, picks, settings), index }
    },
  )
  .client(async (queryClient: QueryClient, { info, search }: ComparisonRequest) => {
    void prefetchSnapshot(queryClient, comparisonSources(search, info)).catch(() => undefined)
    return null
  })

const metricSchema = z.enum(METRICS)
const sourceSchema = z.catch(z.optional(z.string()), undefined)
/** One metric or several; a metric this build doesn't know is dropped, keeping the rest. */
const metricListSchema = z.catch(
  z.pipe(
    z.transform((value: unknown) => {
      const metrics = [value].flat().filter((metric) => metricSchema.safeParse(metric).success)

      return metrics.length > 0 ? metrics : undefined
    }),
    z.optional(z.array(metricSchema)),
  ),
  undefined,
)
const compareSearchSchema = z.object({
  x: z.catch(metricSchema, "cost"),
  xSource: sourceSchema,
  y: z.catch(metricSchema, "score"),
  ySource: sourceSchema,
  /** Absent while the chart is two-dimensional; present switches it to the cube. */
  z: z.catch(z.optional(metricSchema), undefined),
  zSource: sourceSchema,
  models: z.catch(
    z.pipe(
      z.transform((value: unknown) => (typeof value === "string" ? [value] : value)),
      z.optional(z.array(z.string())),
    ),
    undefined,
  ),
  /** Metrics drawn on a log scale, wherever they sit. */
  log: metricListSchema,
  /** Metrics kept linear for a reader whose settings put every axis on log. */
  linear: metricListSchema,
  /**
   * The 2D chart's kind of graph; absent, the reader's last pick on this graph tab, or else the
   * one that suits its metrics.
   */
  view: z.catch(z.optional(z.enum(CHART_VIEWS)), undefined),
  /**
   * The open graph chips in the order they were picked, the chart's own last. Absent, just the
   * chart's own is open; empty, none is.
   */
  category: z.catch(
    z.pipe(
      z.transform(parseCategoryList),
      z.optional(z.array(z.custom<CategoryKey>(isCategoryKey))),
    ),
    undefined,
  ),
})

function parseCompareSearch(search: Record<string, unknown>) {
  const parsed = upgradeLegacySearch(compareSearchSchema.parse(search))
  // A metric the link names keeps its axis, then an old metric the upgrade renamed. An axis that
  // fell back to a default, or repeats an earlier axis, takes the first metric no other axis
  // shows; a repeated depth axis is dropped.
  const axes = ["x", "y", "z"] as const
  const named = (axis: (typeof axes)[number]) => search[axis] === parsed[axis]
  const renamed = (axis: (typeof axes)[number]) =>
    !named(axis) && metricSchema.safeParse(search[axis]).success
  const used = new Set<Metric>()
  const kept = new Set<(typeof axes)[number]>()
  for (const claims of [named, renamed])
    for (const axis of axes) {
      const metric = parsed[axis]
      if (metric == null || !claims(axis) || used.has(metric)) continue
      used.add(metric)
      kept.add(axis)
    }
  const open: Array<"x" | "y"> = []
  for (const axis of axes) {
    if (parsed[axis] == null || kept.has(axis)) continue
    if (axis === "z") delete parsed.z
    else open.push(axis)
  }
  for (const axis of open) {
    const metric = [parsed[axis], ...METRICS].find((each) => !used.has(each)) ?? parsed[axis]
    parsed[axis] = metric
    used.add(metric)
  }
  return parsed
}

export const Route = createFileRoute("/")({
  validateSearch: parseCompareSearch,
  server: {
    handlers: {
      // An agent asking for markdown gets this link's chart in words, with the guide to changing
      // it; everyone else falls through to the page.
      GET: async ({ request, next }) => {
        if (!prefersMarkdown(request.headers.get("Accept"))) return next()
        const url = new URL(request.url)
        const [info, snapshot, pins] = await Promise.all([
          api.providers.info(),
          api.models.snapshot(),
          api.graphs.pins(),
        ])
        const search = parseCompareSearch(defaultParseSearch(url.search))
        const markdown = chartMarkdown(info, snapshot, search, url.searchParams, url.origin, pins)

        return new Response(markdown, {
          headers: { "Content-Type": "text/markdown; charset=utf-8", Vary: "Accept" },
        })
      },
    },
  },
  loaderDeps: ({ search }) => ({ search }),
  // The picks, settings and views come from the request's cookies, so the first HTML already
  // shows this reader's own comparison. A failure is left to the page's own error state.
  loader: async ({ context, deps: { search } }) => {
    const [savedPicks, savedChoices, pins] = await Promise.all([
      readPickedModels(),
      readSavedGraphChoices(),
      context.queryClient.ensureQueryData(graphPinsQuery).catch(() => ({})),
    ])
    const loaded = await loadComparison(context.queryClient, {
      info: await context.queryClient.ensureQueryData(providersInfoQueryOptions),
      search,
      picks: search.models ?? savedPicks,
      settings: { ...context.savedSettings, phone: context.phone, pins },
    }).catch(() => null)

    return {
      savedPicks,
      savedChoices,
      slice: loaded?.slice ?? null,
      snapshotIndex: loaded?.index ?? null,
    }
  },
  component: ComparePage,
})

function ComparePage() {
  useMarkRouteHydrated()
  const info = useProvidersInfo()
  const search = Route.useSearch()
  useEffect(() => rememberGraph(search), [search])
  const navigate = Route.useNavigate()
  const queryClient = useQueryClient()
  const router = useRouter()
  const reduceMotion = useReducedMotion()
  const axes = axisSettings(search, info)
  const unavailable = unavailableMetrics(axes, info)
  const { savedPicks, savedChoices, slice, snapshotIndex } = Route.useLoaderData()
  // Starts once the page has hydrated: the server never fetches the parts, so they stay out of
  // the HTML. Hydration draws from the server's slice even when the parts are already cached, as
  // they are when the settings opened first, so the first render matches the server's.
  const hydrated = useHydrated()
  const loaded = useModelSnapshot({
    sources: comparisonSources(search, info),
    enabled: hydrated,
    rest: true,
    seed: snapshotIndex,
  })
  // Drawn only once this chart's sources are in; until then the slice or the skeleton stands in.
  const snapshot = hydrated ? loaded.snapshot : undefined
  // Checks across every source wait for all of them, so a source still on its way never reads
  // as one with nothing to show.
  const fullSnapshot = hydrated ? loaded.complete : undefined
  const isError = hydrated && loaded.isError
  const { data: examplePosts } = useQuery({ ...examplesQuery, select: postsByModel })
  const { data: pins } = useQuery(graphPinsQuery)
  const [settings, setSettings] = useSettings()
  // Where the open Axes sheet wants the chart's own controls.
  const [controlsSlot, setControlsSlot] = useState<HTMLElement | null>(null)
  const { hiddenProviders, vendorLogos, paretoFrontier } = settings
  const phone = usePhone()
  const logScale = settings.logScale ?? phone
  // Changing an axis source re-filters the whole snapshot; nothing is refetched. Until it
  // arrives, the server's slice draws the opening chart with the picks it worked out.
  const data = useMemo(() => {
    const comparisonSettings = { hiddenProviders, phone, pins }

    if (snapshot) return comparisonModels(snapshot, info, search, comparisonSettings)
    if (!slice) return undefined

    return {
      models: comparisonModels(slice.snapshot, info, search, comparisonSettings).models,
      defaultModels: slice.defaultModels,
    }
  }, [snapshot, slice, info, search, hiddenProviders, phone, pins])
  const isPending = !data && !isError
  // Distinguishes "user just added Z" (animate the cube open) from a deep link (start solved).
  const [morphPhase, setMorphPhase] = useState<MorphPhase>("instant")
  const [highlightedModel, setHighlightedModel] = useState<string | null>(null)
  // Saved here or in another tab; a shared link's models still override them below.
  const pickedModels = usePickedModels(savedPicks)
  const category = activeCategoryGraph(axes, info)
  const open = openGraphs(category, search.category)
  // What the reader changed on this graph tab's chart; the settings decide everything else.
  const [graphChoices, updateGraphChoices] = useGraphChoices(savedChoices, category)
  // A chart no graph tab describes keeps its frontier switch for this page only.
  const [looseFrontier, setLooseFrontier] = useState<boolean | null>(null)

  function updateSearch(update: Partial<typeof search>) {
    void navigate({
      search: (previous) => ({ ...previous, ...update }),
      replace: true,
      resetScroll: false,
    })
  }

  function handleSourceChange(axis: AxisKey, source: ProviderName) {
    void chooseSource(axis, source)
  }

  async function chooseSource(axis: AxisKey, source: ProviderName) {
    const next = { ...search, [AXIS_SOURCE_KEY[axis]]: source }
    // The closest chart the new source can draw needs every source's rows, which may still be
    // arriving in the background.
    const whole = fullSnapshot ?? (await fetchWholeSnapshot(queryClient).catch(() => undefined))
    const compatible = whole ? compatibleComparison(next, info, whole, pins) : next
    const { search: switched, moved } = switchedGraph(
      {
        ...search,
        ...compatible,
        z: compatible.z,
        xSource: compatible.xSource,
        ySource: compatible.ySource,
        zSource: compatible.zSource,
      },
      // Only a move between open chips opens one; with none open the chart keeps its choices.
      category != null && open.includes(category) ? category : null,
      info,
    )
    setMorphPhase("instant")
    // A move to another open chip promises its chart, as a click on the chip does.
    void navigate({
      search: switched,
      state: { graphShortcut: moved },
      replace: true,
      resetScroll: false,
    })
  }

  const unavailableChoices = useMemo(() => {
    const choices = (axis: AxisKey) =>
      fullSnapshot
        ? METRICS.filter((metric) => {
            if (search[axis] === metric) return false
            const candidate = { ...search, [axis]: metric, [AXIS_SOURCE_KEY[axis]]: undefined }
            return !hasMeaningfulComparison(candidate, info, fullSnapshot, pins)
          })
        : []
    return { x: choices("x"), y: choices("y"), z: choices("z") }
  }, [search, info, fullSnapshot, pins])

  // A chip whose benchmark sent nothing this time is switched off rather than opening an empty chart.
  const unavailableCategories = useMemo(
    () =>
      fullSnapshot
        ? CATEGORY_GRAPHS.filter((graph) => {
            const candidate = categoryGraphSearch(graph, info)

            return (
              candidate != null && !hasMeaningfulComparison(candidate, info, fullSnapshot, pins)
            )
          }).map((graph) => graph.key)
        : [],
    [info, fullSnapshot, pins],
  )

  /** Changing a metric drops its source override so the new metric starts on its own default. */
  function handleMetricChange(axis: AxisKey, metric: Metric | null) {
    if (axis === "z") {
      if (metric == null) {
        if (reduceMotion) handleExitComplete()
        else setMorphPhase("out")
        return
      }

      if (search.z == null) setMorphPhase("in")
      updateSearch({ z: metric, zSource: undefined })
      return
    }

    if (metric == null) return
    updateSearch(
      axis === "x" ? { x: metric, xSource: undefined } : { y: metric, ySource: undefined },
    )
  }

  function handleAxisChange(axis: AxisKey, change: Partial<AxisSetting>) {
    if (change.source != null) {
      handleSourceChange(axis, change.source)
      return
    }

    if ("metric" in change) handleMetricChange(axis, change.metric ?? null)
  }

  /** Both axes are filled before the hinge that calls this is offered at all. */
  function handleSwapAxes(first: AxisKey, second: AxisKey) {
    const firstMetric = search[first]
    const secondMetric = search[second]
    if (firstMetric == null || secondMetric == null) return

    const update: Partial<typeof search> = {}
    update[first] = secondMetric
    update[second] = firstMetric
    update[AXIS_SOURCE_KEY[first]] = search[AXIS_SOURCE_KEY[second]]
    update[AXIS_SOURCE_KEY[second]] = search[AXIS_SOURCE_KEY[first]]
    updateSearch(update)
  }

  function handleExitComplete() {
    setMorphPhase("instant")
    updateSearch({ z: undefined, zSource: undefined })
  }

  // A graph shortcut promises a chart, so when none of the picks has results on its benchmark
  // it pins that benchmark's defaults to the URL. The saved picks stay as they were.
  const fromGraphShortcut = useRouterState({
    select: (state) => state.location.state.graphShortcut === true,
  })
  useEffect(() => {
    const picks = search.models ?? pickedModels
    if (!fromGraphShortcut || !data || picks == null) return
    // With every provider hidden there are no defaults either, so the picks stay for later.
    if (data.defaultModels.length === 0) return
    if (data.models.some((model) => picks.includes(model.model))) return
    void navigate({
      search: (previous) => ({ ...previous, models: data.defaultModels }),
      replace: true,
      resetScroll: false,
    })
  }, [fromGraphShortcut, data, search.models, pickedModels, navigate])

  // A shared link's models win, then this browser's own picks, then the benchmark's defaults.
  const selected = useMemo(
    () => search.models ?? pickedModels ?? data?.defaultModels ?? [],
    [search.models, pickedModels, data],
  )

  /** Picks are entry ids, so they carry across benchmarks; ones a benchmark lacks wait unseen. */
  function pickModels(models: Array<string>) {
    void savePickedModels(models)
    updateSearch({ models })
  }

  function resetModels() {
    void savePickedModels(null)
    updateSearch({ models: undefined })
  }

  // Memoized so hovering a pill re-renders the page without handing the chart new models.
  const selectedModels = useMemo(() => {
    const ids = new Set(selected)

    return data?.models.filter((model) => ids.has(model.model)) ?? []
  }, [data, selected])
  // Without logos, every point falls back to the plain dot the chart draws for a logoless vendor.
  const chartModels = useMemo(
    () =>
      vendorLogos ? selectedModels : selectedModels.map((model) => ({ ...model, logoUrl: null })),
    [selectedModels, vendorLogos],
  )
  // The link's choices win, then this graph tab's, then the log scale setting.
  const logMetrics = METRICS.filter((metric) => {
    if (search.log?.includes(metric)) return true
    if (search.linear?.includes(metric)) return false

    return graphChoices.log?.[metric] ?? logScale
  })

  /** Kept in the link, and remembered for the graph tab, so the tab reopens with it. */
  function setLogMetric(metric: Metric, log: boolean) {
    const without = (metrics: Array<Metric> = []) => metrics.filter((other) => other !== metric)
    const nextLog = log ? [...without(search.log), metric] : without(search.log)
    const nextLinear = log ? without(search.linear) : [...without(search.linear), metric]

    updateGraphChoices((current) => ({ ...current, log: { ...current.log, [metric]: log } }))
    updateSearch({
      log: nextLog.length > 0 ? nextLog : undefined,
      linear: nextLinear.length > 0 ? nextLinear : undefined,
    })
  }

  // A link's view wins, then the one this reader last picked on this graph tab.
  const view = search.view ?? graphChoices.view

  /** Kept in the link, and remembered for the graph tab, so the tab reopens on it. */
  function pickView(next: ChartView) {
    updateGraphChoices((current) => ({ ...current, view: next }))
    updateSearch({ view: next })
  }

  // The frontier isn't in the link: this graph tab's switch, or else the setting.
  const frontier = (category == null ? looseFrontier : graphChoices.pareto) ?? paretoFrontier

  function setFrontier(on: boolean) {
    if (category == null) setLooseFrontier(on)
    else updateGraphChoices((current) => ({ ...current, pareto: on }))
  }

  /**
   * Pins the models, sources, log axes and view on screen, so the link keeps showing this
   * comparison after the default picks or default benchmarks move on, and to a reader
   * whose settings or own choices on this graph differ.
   */
  function shareLink() {
    // Only axes a log scale fits, so the setting never writes a metric it can't draw on log.
    const shown = (["x", "y", "z"] as const).flatMap((axis) => {
      const { metric, source } = axes[axis]

      return metric != null && isRatioMetric(metric, source, info) ? [metric] : []
    })
    const pinnedLog = logMetrics.filter(
      (metric) => shown.includes(metric) || search.log?.includes(metric),
    )
    const pinnedLinear = METRICS.filter(
      (metric) =>
        !logMetrics.includes(metric) && (shown.includes(metric) || search.linear?.includes(metric)),
    )
    const location = router.buildLocation({
      to: "/",
      search: {
        ...search,
        ...shareSources(search, info),
        models: selected,
        log: pinnedLog.length > 0 ? pinnedLog : undefined,
        linear: pinnedLinear.length > 0 ? pinnedLinear : undefined,
        view,
      },
    })

    return new URL(location.href, window.location.origin).href
  }
  const quality = useMemo(() => {
    const plot = buildPlotData(selectedModels, { x: search.x, y: search.y, z: search.z })
    return { modelCount: plot.modelCount, ...plotQuality(plot) }
  }, [selectedModels, search.x, search.y, search.z])
  // The list can highlight models that are not on the chart; those emphasise nothing.
  const highlight =
    highlightedModel != null && selected.includes(highlightedModel) ? highlightedModel : null
  const controlsDisabled = !data
  const examples = chartExamples(
    examplePosts,
    selectedModels.map((model) => model.model),
    open,
  )
  const picker = (
    <ModelPicker
      models={data?.models ?? []}
      selected={selected}
      onChange={pickModels}
      onReset={search.models || pickedModels ? resetModels : undefined}
      onHighlightChange={setHighlightedModel}
      disabled={controlsDisabled}
      shortcut
    />
  )

  /** Why the chart is empty, and the one action that gets it back. */
  function emptyState(): {
    title: string
    hint?: string
    action: string
    onAction: () => void
  } | null {
    if (!data || selectedModels.length > 0) return null

    if (unavailable.length > 0) {
      return {
        title: `${unavailable.map(({ metric }) => METRIC_CONFIG[metric!].label).join(" and ")} unavailable for this ${scoreSourceOf(axes) == null ? "" : "score "}benchmark`,
        hint:
          scoreSourceOf(axes) == null
            ? "No benchmark measures both. Change an axis, or compare token price."
            : "Pick another score source, or compare token price.",
        action: "Compare token price",
        onAction: () =>
          updateSearch({
            x: "price",
            y: "score",
            z: undefined,
            xSource: undefined,
            ySource: scoreSourceOf(axes) ?? undefined,
            zSource: undefined,
          }),
      }
    }

    if (data.models.length === 0 && hiddenProviders.length > 0) {
      return {
        title: "No models from the providers you have on",
        action: "Turn all providers on",
        onAction: () => setSettings((current) => ({ ...current, hiddenProviders: [] })),
      }
    }

    return {
      title:
        data.models.length === 0
          ? "No models have all selected metrics"
          : selected.length === 0
            ? "Select models to compare"
            : "No selected models are available",
      action: "Restore default comparison",
      onAction: () => {
        void savePickedModels(null)
        updateSearch({
          x: "cost",
          y: "score",
          z: undefined,
          xSource: undefined,
          ySource: undefined,
          zSource: undefined,
          models: undefined,
        })
      },
    }
  }
  const empty = emptyState()
  const axisFields = {
    axes,
    onAxisChange: handleAxisChange,
    onSwapAxes: handleSwapAxes,
    disabled: controlsDisabled,
    unavailableMetrics: unavailableChoices,
    graphs: category == null ? [] : open,
  }

  return (
    <PageShell
      className={cn(PAGE_FILL_CLASS, GRAPHS_PAGE_CLASS, "pt-5 pb-6 max-sm:pt-1.5 max-sm:pb-0")}
    >
      <h1 className="sr-only">Compare language models</h1>
      {/* Side by side, the controls set the width and the tabs take it, paging past it, so the
          two read as one block over the chart. Stacked, each keeps its own place in the page. */}
      <div className="contents min-[56rem]:mx-auto min-[56rem]:block min-[56rem]:w-fit min-[56rem]:max-w-full min-[56rem]:shrink-0">
        <CategoryTabs
          open={open}
          current={category}
          unavailable={unavailableCategories}
          className="max-sm:col-span-2 max-sm:row-start-1 max-sm:mb-1.5 min-[56rem]:w-0 min-[56rem]:min-w-full"
        />
        <AxisControls {...axisFields}>{picker}</AxisControls>
      </div>
      <AxesSheet disabled={controlsDisabled} onControlsSlot={setControlsSlot}>
        <AxisFields layout="sheet" {...axisFields} />
      </AxesSheet>
      <p aria-live="polite" className="sr-only">
        {search.z ? `3D chart, depth axis ${METRIC_CONFIG[search.z].label}` : "2D chart, two axes"}
      </p>

      {isPending ? <ChartSkeleton /> : null}
      {isError && !data ? (
        <DataError className={CHART_FRAME_CLASS}>Unable to load model data</DataError>
      ) : null}
      {empty ? (
        <DataState className={CHART_FRAME_CLASS} title={empty.title}>
          {empty.hint ? (
            <p className="text-muted-foreground text-field mx-auto mb-3 max-w-sm">{empty.hint}</p>
          ) : null}
          <Button variant="outline" size="xl" onClick={empty.onAction}>
            {empty.action}
          </Button>
          {data && data.models.length > 0 ? (
            <ModelPicker
              models={data.models}
              selected={selected}
              onChange={pickModels}
              className="mx-auto max-w-sm"
            />
          ) : null}
        </DataState>
      ) : null}
      {data && quality.modelCount > 1 && quality.flatAxes.length > 0 ? (
        <Alert className="mb-3 max-sm:col-span-2 max-sm:row-start-3 max-sm:mt-2">
          <AlertTitle>
            {`Every model has the same ${quality.flatAxes.map((axis) => METRIC_CONFIG[search[axis]!].label.toLowerCase()).join(" and ")}. Add models or change metrics.`}
          </AlertTitle>
        </Alert>
      ) : null}
      {data && selectedModels.length > 0 ? (
        <Suspense fallback={<ChartSkeleton />}>
          {search.z ? (
            <ChartChunkErrorBoundary phase={morphPhase} onExitComplete={handleExitComplete}>
              <ComparisonChart3D
                models={chartModels}
                metrics={{ x: search.x, y: search.y, z: search.z }}
                sources={{ x: axes.x.source, y: axes.y.source, z: axes.z.source }}
                phase={morphPhase}
                onExitComplete={handleExitComplete}
                getShareLink={shareLink}
                logMetrics={logMetrics}
                examples={examples}
                highlight={highlight}
              />
            </ChartChunkErrorBoundary>
          ) : (
            // Sized from its container, which the server can't measure: drawn there, it
            // comes out at a guessed size and jumps once the browser redraws it.
            <ClientOnly fallback={<ChartSkeleton />}>
              <ChartControlsSlot value={controlsSlot}>
                <ComparisonChart
                  models={chartModels}
                  sources={{ x: axes.x.source, y: axes.y.source }}
                  xMetric={search.x}
                  yMetric={search.y}
                  highlight={highlight}
                  getShareLink={shareLink}
                  logMetrics={logMetrics}
                  onLogMetricChange={setLogMetric}
                  view={view}
                  onViewChange={pickView}
                  frontier={frontier}
                  onFrontierChange={setFrontier}
                  examples={examples}
                />
              </ChartControlsSlot>
            </ClientOnly>
          )}
        </Suspense>
      ) : null}
    </PageShell>
  )
}
