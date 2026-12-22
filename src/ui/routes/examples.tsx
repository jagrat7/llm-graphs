import { RiCloseLine, RiHeart3Line, RiLineChartLine, RiTimeLine } from "@remixicon/react"
import { useSuspenseQuery } from "@tanstack/react-query"
import { Link, createFileRoute } from "@tanstack/react-router"
import { z } from "zod"

import type { PickableModel } from "#/ui/lib/model-view"

import type { ExamplePost, ModelExamples } from "#/server/api"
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
  WRITING_EXCERPTS,
  examplesQuery,
  filterOptions,
  isExampleSort,
  postsByModel,
  sortPosts,
  type ExampleSort,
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

const WIDEST_ROW_OF_CARDS = 8
const ROWS_ABOVE_THE_CUT = 2
const FIRST_CARDS = WIDEST_ROW_OF_CARDS * (ROWS_ABOVE_THE_CUT + 1)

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

export const Route = createFileRoute("/examples")({
  validateSearch: (search) => examplesSearchSchema.parse(search),
  loader: async ({ context }) => {
    await context.queryClient.ensureQueryData(examplesQuery)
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
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const options: Array<ExampleModel> = (examples?.models ?? []).map((model) => ({
    model: model.id,
    displayName: model.name,
    vendor: model.vendor,
    releaseDate: model.releaseDate,
    chartColor: vendorColor(model),
    logoUrl: logoDataUrl(model.logo ?? undefined),
    best: model.best,
  }))
  const models = new Map(options.map((option) => [option.model, option]))
  const posts = new Map((examples?.posts ?? []).map((post) => [post.id, post]))
  const current = new Map((examples?.models ?? []).map((model) => [model.formerId, model.id]))
  const picked = [
    ...new Set(
      (search.models ?? [])
        .map((id) => (models.has(id) ? id : current.get(id)))
        .filter((id) => id != null),
    ),
  ]
  const sort = search.sort ?? "newest"
  const open = search.category ?? []
  const withPosts = (examples?.groups ?? []).filter((group) => group.posts.length > 0)
  // Open chips' filter lists only their own models; every subject together would be too many
  // to scan.
  const offered = filterOptions(options, postsByModel(examples), open, picked)

  const groups = withPosts.filter(
    (group) => picked.length === 0 || group.models.some((model) => picked.includes(model)),
  )
  const shown = CATEGORY_GRAPHS.filter(
    (graph) =>
      (open.length === 0 || open.includes(graph.key)) &&
      groups.some((group) => group.category === graph.key),
  )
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
            onChange={(next) =>
              void navigate({
                search: (previous) => ({ ...previous, models: next.length > 0 ? next : undefined }),
                replace: true,
                resetScroll: false,
              })
            }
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
      ) : shown.length === 0 ? (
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
        shown.map((graph) => (
          <CategoryExamples
            key={graph.key}
            graph={graph}
            groups={groups.filter((group) => group.category === graph.key)}
            ranked={[
              ...new Set(
                withPosts.flatMap((group) => (group.category === graph.key ? group.models : [])),
              ),
            ].flatMap((id) => models.get(id) ?? [])}
            picked={picked}
            models={models}
            posts={posts}
            sort={sort}
          />
        ))
      )}
    </PageShell>
  )
}

function CategoryExamples({
  graph,
  groups,
  ranked,
  picked,
  models,
  posts,
  sort,
}: {
  graph: (typeof CATEGORY_GRAPHS)[number]
  groups: ReadonlyArray<ExampleGroup>
  ranked: ReadonlyArray<ExampleModel>
  picked: ReadonlyArray<string>
  models: ReadonlyMap<string, ExampleModel>
  posts: ReadonlyMap<string, ExamplePost>
  sort: ExampleSort
}) {
  const info = useProvidersInfo()
  const search = categoryGraphSearch(graph, info)
  const source = search ? axisSettings(search, info).y.source : null
  const reading = (model: ExampleModel) =>
    (source ? model.best[source]?.[METRIC_CONFIG[graph.y].dataKey] : null) ?? null
  // A model no board has scored can't be drawn; with none that can, the chart opens on its own picks.
  const charted = ranked.flatMap(({ model, best }) => (Object.keys(best).length > 0 ? [model] : []))
  const headingId = `examples-${graph.key}`
  // Every model's posts together, so a new post never waits below another model's old ones.
  const entries = groups.flatMap((group) =>
    group.posts.flatMap((id) => {
      const post = posts.get(id)

      return post ? [{ post, models: shownModels(group, models) }] : []
    }),
  )
  const cards = sortPosts(entries, sort).map(({ post, models: shown }) =>
    post.source === "hn" ? (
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
    ),
  )

  return (
    <section
      id={graph.key}
      aria-labelledby={headingId}
      className="border-border/60 grid scroll-mt-(--header-height) grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-4 border-t py-6 max-sm:gap-y-3 max-sm:py-5 lg:grid-cols-[15rem_minmax(0,1fr)]"
    >
      <div className="lg:sticky lg:top-[calc(var(--header-height)+1.5rem)] lg:self-start">
        <div className="flex items-center gap-2">
          <h2 id={headingId} className="text-title font-medium">
            <a
              href={`#${graph.key}`}
              className="max-sm:min-h-control-lg flex items-center gap-2 underline-offset-4 hover:underline"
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
              className={cn(
                buttonVariants({ variant: "outline", size: "sm" }),
                "max-sm:h-control-lg ms-auto",
              )}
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
                <Link
                  to="/examples"
                  search={(previous) => {
                    const next = picked.includes(model.model)
                      ? picked.filter((id) => id !== model.model)
                      : [...picked, model.model]

                    return { ...previous, models: next.length > 0 ? next : undefined }
                  }}
                  replace
                  resetScroll={false}
                  data-model={model.model}
                  aria-current={picked.includes(model.model) ? "page" : undefined}
                  className={cn(
                    CHECK_ROW_CLASS,
                    "aria-[current=page]:bg-foreground/10 -outline-offset-2 transition-colors",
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
                </Link>
              </li>
            ))}
        </ul>
      </div>
      <ShowMore className="max-sm:max-h-[49rem]">
        <div className={X_POST_ROW_CLASS}>
          {cards.slice(0, FIRST_CARDS)}
          <ShowMoreRest>{cards.slice(FIRST_CARDS)}</ShowMoreRest>
        </div>
      </ShowMore>
    </section>
  )
}
