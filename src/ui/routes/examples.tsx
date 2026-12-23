import { RiCloseLine, RiHeart3Line, RiLineChartLine, RiTimeLine } from "@remixicon/react"
import type { QueryClient } from "@tanstack/react-query"

import { noop, useQuery, useSuspenseQuery } from "@tanstack/react-query"
import { Link, createFileRoute } from "@tanstack/react-router"
import { createIsomorphicFn } from "@tanstack/react-start"
import { z } from "zod"

import type { PickableModel } from "#/ui/lib/model-view"

import { api, type ExamplePost, type ModelExamples } from "#/server/api"
import { CategoryIcon, CategoryTabs } from "#/ui/components/category-tabs"
import { DataState } from "#/ui/components/data-state"
import { HnPostCard } from "#/ui/components/hn-post-card"
import { ModelLogo } from "#/ui/components/model-logo"
import { ModelPicker } from "#/ui/components/model-picker"
import { PageShell } from "#/ui/components/page-shell"
import { ShowMore, ShowMoreRest } from "#/ui/components/show-more"
import { SourceLogo } from "#/ui/components/source-logo"
import { buttonVariants } from "#/ui/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/ui/components/ui/select"
import { X_POST_ROW_CLASS, XPostCard } from "#/ui/components/x-post-card"
import { APP_NAME } from "#/ui/lib/app-meta"
import {
  CATEGORY_GRAPHS,
  categoryGraphSearch,
  isCategoryKey,
  parseCategoryList,
  type CategoryKey,
} from "#/ui/lib/category-graphs"
import {
  FIRST_CARDS,
  WRITING_EXCERPTS,
  examplePostsQuery,
  exampleSections,
  examplesQuery,
  filterOptions,
  groupsAbout,
  isExampleSort,
  openingPosts,
  openingPostsQuery,
  pickedModels,
  postsByModel,
  type ExampleSort,
  type ExamplesSearch,
} from "#/ui/lib/examples"
import { axisSettings } from "#/ui/lib/graph-state"
import { CHECK_ROW_CLASS } from "#/ui/lib/layout-styles"
import { formatMetric, METRIC_CONFIG, metricAxisLabel } from "#/ui/lib/metrics"
import { logoDataUrl, vendorColor } from "#/ui/lib/model-view"
import { useMarkRouteHydrated } from "#/ui/lib/route-hydration"
import { sourceLabel } from "#/ui/lib/sources"
import { COUNT_TEXT_CLASS } from "#/ui/lib/text-styles"
import { useProvidersInfo } from "#/ui/lib/use-providers-info"
import { cn } from "#/ui/lib/utils"

const examplesSearchSchema = z.object({
  /** The open chips in the order they were picked; absent, every subject is shown. */
  category: z.catch(
    z.pipe(
      z.transform(parseCategoryList),
      z.optional(z.array(z.custom<CategoryKey>(isCategoryKey))),
    ),
    undefined,
  ),
  models: z.catch(
    z.pipe(
      z.transform((value: unknown) => (typeof value === "string" ? [value] : value)),
      z.optional(z.array(z.string())),
    ),
    undefined,
  ),
  sort: z.catch(z.optional(z.custom<ExampleSort>(isExampleSort)), undefined),
})

const SORT_OPTIONS = [
  { sort: "newest", label: "Newest", Icon: RiTimeLine },
  { sort: "liked", label: "Most liked", Icon: RiHeart3Line },
] as const

/**
 * The HTML carries only the posts it draws, and the browser fetches every post once it has
 * hydrated. Until then a filter waits only for posts the page didn't open with, and if they
 * can't be fetched it shows the ones it has. A move here from another page has none yet, so it
 * fetches them all, alongside the index.
 */
const loadPosts = createIsomorphicFn()
  .server(
    async (
      queryClient: QueryClient,
      examples: Promise<ModelExamples | null>,
      search: ExamplesSearch,
    ) => {
      const [index, tagged] = await Promise.all([examples, api.xPosts.taggedPosts()])
      const opening = openingPosts(index, search)
      queryClient.setQueryData(
        openingPostsQuery.queryKey,
        (tagged?.posts ?? []).filter((post) => opening.has(post.id)),
      )
    },
  )
  .client(
    async (
      queryClient: QueryClient,
      examples: Promise<ModelExamples | null>,
      search: ExamplesSearch,
    ) => {
      const everyPost = queryClient.query({ ...examplePostsQuery, staleTime: "static" })
      const loaded = everyPost.catch(noop)
      const index = await examples
      if (index == null) return
      const opened = queryClient.getQueryData(openingPostsQuery.queryKey)
      if (opened == null) {
        await everyPost
        return
      }

      const inHand = new Set(opened.map((post) => post.id))
      const needed = openingPosts(index, search)
      if ([...needed].some((id) => !inHand.has(id))) await loaded
    },
  )

export const Route = createFileRoute("/examples")({
  validateSearch: (search) => examplesSearchSchema.parse(search),
  loaderDeps: ({ search: { category, models, sort } }) => ({ category, models, sort }),
  loader: async ({ context: { queryClient }, deps }) => {
    const examples = queryClient.query({ ...examplesQuery, staleTime: "static" })
    await Promise.all([loadPosts(queryClient, examples, deps), examples])
  },
  head: () => ({
    meta: [
      { title: `Examples — ${APP_NAME}` },
      // X refuses a video request that names another site as its referrer.
      { name: "referrer", content: "same-origin" },
    ],
  }),
  component: ExamplesPage,
})

type ExampleModel = PickableModel & Pick<ModelExamples["models"][number], "best">
type ExampleGroup = ModelExamples["groups"][number]

const UNKNOWN_MODEL = { logoUrl: null, chartColor: vendorColor({ hue: null }) }

function shownModels(group: ExampleGroup, models: ReadonlyMap<string, ExampleModel>) {
  const names = group.label.split(" vs ")
  const oneNameEach = names.length === group.models.length

  return names.map((displayName, index) => ({
    ...(models.get(group.models[oneNameEach ? index : 0]) ?? UNKNOWN_MODEL),
    displayName,
  }))
}

function ExamplesPage() {
  useMarkRouteHydrated()
  const { data: examples } = useSuspenseQuery(examplesQuery)
  const { data: opening = [] } = useQuery(openingPostsQuery)
  const { data: everyPost } = useQuery(examplePostsQuery)
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const options: Array<ExampleModel> = (examples?.models ?? []).map((model) => ({
    model: model.id,
    displayName: model.name,
    vendor: model.vendor,
    releaseDate: model.releaseDate,
    chartColor: vendorColor(model),
    logoUrl: logoDataUrl(model.vendor == null ? undefined : examples?.logos[model.vendor]),
    best: model.best,
  }))
  const models = new Map(options.map((option) => [option.model, option]))
  const posts = new Map((everyPost ?? opening).map((post) => [post.id, post]))
  const picked = pickedModels(examples, search)
  const pick = (next: ReadonlyArray<string>) =>
    void navigate({
      search: (previous) => ({ ...previous, models: next.length > 0 ? [...next] : undefined }),
      replace: true,
      resetScroll: false,
    })
  const sort = search.sort ?? "newest"
  const open = search.category ?? []
  const withPosts = groupsAbout(examples, [])
  // Open chips' filter lists only their own models; every subject together would be too many
  // to scan.
  const offered = filterOptions(options, postsByModel(examples), open, picked)

  const groups = groupsAbout(examples, picked)
  const sections = exampleSections(examples, search)
  return (
    <PageShell className="flex flex-col pt-5 pb-12 max-sm:pt-3">
      <h1 className="sr-only">Examples</h1>
      <div className="mx-auto mb-4 w-xl max-w-full">
        <CategoryTabs
          target="examples"
          className="w-0 min-w-full"
          only={CATEGORY_GRAPHS.flatMap((graph) =>
            withPosts.some((group) => group.category === graph.key) ? [graph.key] : [],
          )}
          open={open}
          unavailable={CATEGORY_GRAPHS.flatMap((graph) =>
            groups.some((group) => group.category === graph.key) ? [] : [graph.key],
          )}
        />
        <div className="flex items-start gap-2">
          <ModelPicker
            models={offered}
            selected={picked}
            onChange={pick}
            shortcut
            emptyMeansAll
            onClear={
              search.models != null || search.category != null
                ? () =>
                    void navigate({
                      search: (previous) => ({ sort: previous.sort }),
                      replace: true,
                      resetScroll: false,
                    })
                : undefined
            }
            placeholder="Filter by model"
            className="min-w-0 flex-1 sm:min-h-[calc(var(--control-xl)+var(--chip)+0.5rem)] [&_input]:text-ellipsis"
          />
          <Select
            value={sort}
            onValueChange={(next) => {
              if (isExampleSort(next)) {
                void navigate({
                  search: (previous) => ({
                    ...previous,
                    sort: next === "newest" ? undefined : next,
                  }),
                  replace: true,
                  resetScroll: false,
                })
              }
            }}
          >
            <SelectTrigger
              size="xl"
              aria-label="Sort posts"
              className="text-muted-foreground hover:text-foreground shrink-0 px-3 max-sm:px-2.5"
            >
              <SelectValue className="text-foreground">
                {SORT_OPTIONS.filter((option) => option.sort === sort).map(({ label, Icon }) => (
                  <span key={label} className="flex items-center gap-2">
                    <Icon aria-hidden="true" className="size-4 max-sm:hidden" />
                    {label}
                  </span>
                ))}
              </SelectValue>
            </SelectTrigger>
            <SelectContent
              alignItemWithTrigger={false}
              align="end"
              className="text-field w-max min-w-(--anchor-width)"
            >
              {SORT_OPTIONS.map(({ sort: option, label, Icon }) => (
                <SelectItem key={option} value={option} className="pr-8">
                  <Icon aria-hidden="true" className="size-4" />
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      {examples == null ? (
        <DataState className="min-h-80" title="The examples aren't loading right now." />
      ) : sections.length === 0 ? (
        <DataState className="min-h-80" title="No examples for these models yet.">
          <Link
            to="/examples"
            search={(previous) => ({ sort: previous.sort })}
            className={cn(buttonVariants({ variant: "outline", size: "xl" }))}
          >
            All examples
          </Link>
        </DataState>
      ) : (
        sections.map(({ graph, posts: listed }) => (
          <CategoryExamples
            key={graph.key}
            graph={graph}
            listed={listed}
            ranked={[
              ...new Set(
                withPosts.flatMap((group) => (group.category === graph.key ? group.models : [])),
              ),
            ].flatMap((id) => models.get(id) ?? [])}
            picked={picked}
            onToggle={(model) =>
              pick(
                picked.includes(model) ? picked.filter((id) => id !== model) : [...picked, model],
              )
            }
            models={models}
            posts={posts}
          />
        ))
      )}
    </PageShell>
  )
}

function CategoryExamples({
  graph,
  listed,
  ranked,
  picked,
  onToggle,
  models,
  posts,
}: {
  graph: (typeof CATEGORY_GRAPHS)[number]
  listed: ReadonlyArray<{ id: string; group: ExampleGroup }>
  ranked: ReadonlyArray<ExampleModel>
  picked: ReadonlyArray<string>
  onToggle: (model: string) => void
  models: ReadonlyMap<string, ExampleModel>
  posts: ReadonlyMap<string, ExamplePost>
}) {
  const info = useProvidersInfo()
  const search = categoryGraphSearch(graph, info)
  const source = search ? axisSettings(search, info).y.source : null
  const reading = (model: ExampleModel) =>
    (source ? model.best[source]?.[METRIC_CONFIG[graph.y].dataKey] : null) ?? null
  // A model no board has scored can't be drawn; with none that can, the chart opens on its own picks.
  const charted = ranked.flatMap(({ model, best }) => (Object.keys(best).length > 0 ? [model] : []))
  const headingId = `examples-${graph.key}`
  const cardOf = ({ id, group }: (typeof listed)[number]) => {
    const post = posts.get(id)
    if (!post) return null
    const shown = shownModels(group, models)

    return post.source === "hn" ? (
      <HnPostCard key={post.id} post={post} models={shown} />
    ) : (
      <XPostCard
        key={post.id}
        post={post}
        models={shown}
        excerpt={
          graph.key === "chat" && post.media[0]
            ? WRITING_EXCERPTS.get(post.media[0].previewUrl)
            : undefined
        }
      />
    )
  }

  return (
    <section
      id={graph.key}
      aria-labelledby={headingId}
      className="border-border/60 grid scroll-mt-(--header-height) grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-4 border-t py-6 max-sm:gap-y-3 max-sm:py-5 lg:grid-cols-[15rem_minmax(0,1fr)]"
    >
      <div className="lg:sticky lg:top-[calc(var(--header-height)+1.5rem)] lg:self-start">
        <div className="flex items-center gap-2">
          <h2 id={headingId} className="text-title min-w-0 font-medium">
            <a
              href={`#${graph.key}`}
              className="max-sm:min-h-control-sm flex items-center gap-2 underline-offset-4 hover:underline"
            >
              <CategoryIcon category={graph.key} className="size-4" />
              {graph.label}
            </a>
          </h2>
          {search ? (
            <Link
              to="/"
              search={{ ...search, models: charted.length > 0 ? charted : undefined }}
              aria-label={`${graph.label} chart`}
              className={cn(buttonVariants({ variant: "outline", size: "sm" }), "ms-auto")}
            >
              <RiLineChartLine aria-hidden="true" />
              Chart
            </Link>
          ) : null}
        </div>
        {source ? (
          <p className="text-muted-foreground text-control mt-3 flex flex-wrap justify-between gap-x-3 gap-y-0.5 max-sm:hidden">
            <span className="flex items-center gap-1.5">
              <SourceLogo source={source} className="size-3" />
              {sourceLabel(source, info)}
            </span>
            {metricAxisLabel(graph.y, source, info)}
          </p>
        ) : null}
        <ul className="-mx-1.5 mt-1 grid grid-cols-[minmax(0,1fr)] gap-x-6 max-sm:hidden sm:max-lg:grid-cols-2">
          {ranked
            .toSorted((left, right) => (reading(right) ?? -Infinity) - (reading(left) ?? -Infinity))
            .map((model) => (
              <li key={model.model}>
                <button
                  type="button"
                  onClick={() => onToggle(model.model)}
                  data-model={model.model}
                  aria-pressed={picked.includes(model.model)}
                  className={cn(
                    CHECK_ROW_CLASS,
                    "aria-pressed:bg-foreground/10 w-full text-start -outline-offset-2 transition-colors",
                  )}
                >
                  <ModelLogo
                    logoUrl={model.logoUrl}
                    color={model.chartColor}
                    className="size-3.5"
                  />
                  <span className="truncate">{model.displayName}</span>
                  <span className={cn(COUNT_TEXT_CLASS, "ms-auto shrink-0")}>
                    {formatMetric(reading(model), graph.y, source, info)}
                  </span>
                  <RiCloseLine
                    aria-hidden="true"
                    className={cn(
                      "-me-0.5 size-3.5 shrink-0 opacity-60",
                      !picked.includes(model.model) && "invisible",
                    )}
                  />
                </button>
              </li>
            ))}
        </ul>
      </div>
      <ShowMore className="max-sm:max-h-[49rem]">
        <div className={X_POST_ROW_CLASS}>
          {listed.slice(0, FIRST_CARDS).map(cardOf)}
          <ShowMoreRest>{listed.slice(FIRST_CARDS).map(cardOf)}</ShowMoreRest>
        </div>
      </ShowMore>
    </section>
  )
}
