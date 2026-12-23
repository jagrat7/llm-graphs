import { queryOptions, skipToken } from "@tanstack/react-query"

import type { CategoryKey } from "#/ui/lib/category-graphs"

import { api, type ExamplePost, type ModelExamples } from "#/server/api"
import { EXAMPLE_POSTS_PATH } from "#/packages/contracts"
import { CATEGORY_GRAPHS } from "#/ui/lib/category-graphs"

/** Verbatim passages from the screenshots. Key by image so a replacement never inherits a quote. */
export const WRITING_EXCERPTS = new Map([
  [
    "https://pbs.twimg.com/media/HYLH4tzWIAAcXcb.jpg",
    "Below the splashline swim the Unsung—vast, eyeless choirs of sunken bone that drink every vibration until the masonry splits. We do not fight them with swords. We ring.",
  ],
  [
    "https://pbs.twimg.com/media/HYO19DhbgAABHQt.jpg",
    "Before writing serious code, get 5 strangers to pay you—even $50/month or a paid pilot invoice. If nobody will pay to solve the problem with an ugly prototype or manual service, they won't pay for a polished app either.",
  ],
  [
    "https://pbs.twimg.com/media/HXfhhwnXMAA3O9I.jpg",
    "When anyone can generate a thousand designs, strategies, or essays in seconds, the world doesn't suffer from a shortage of content—it drowns in average output. The bottleneck moves from production to curation.",
  ],
])

export const examplesQuery = queryOptions({
  queryKey: ["x-posts", "examples"],
  queryFn: () => api.xPosts.examples(),
  staleTime: 5 * 60 * 1000,
})

export const examplePostsQuery = queryOptions({
  queryKey: ["x-posts", "posts"],
  queryFn: async (): Promise<Array<ExamplePost>> => {
    const response = await fetch(EXAMPLE_POSTS_PATH)
    if (!response.ok) throw new Error(`Example posts request failed: ${response.status}`)

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- our own route serializes this type
    return (await response.json()) as Array<ExamplePost>
  },
  staleTime: 5 * 60 * 1000,
})

/** The posts the server drew the page with, which it puts here and nothing fetches. */
export const openingPostsQuery = queryOptions<Array<ExamplePost>>({
  queryKey: ["x-posts", "opening"],
  queryFn: skipToken,
  staleTime: Infinity,
  gcTime: Infinity,
})

type ModelPosts = { posts: ReadonlySet<string>; categories: ReadonlySet<string> }

/** Each model's distinct posts, counted as the examples page lists them, and their categories. */
export function postsByModel(examples: ModelExamples | null): ReadonlyMap<string, ModelPosts> {
  const byModel = new Map<string, { posts: Set<string>; categories: Set<string> }>()

  for (const group of examples?.groups ?? []) {
    if (group.posts.length === 0) continue

    for (const model of group.models) {
      const entry = byModel.get(model) ?? { posts: new Set(), categories: new Set() }

      for (const post of group.posts) entry.posts.add(post)
      entry.categories.add(group.category)
      byModel.set(model, entry)
    }
  }

  return byModel
}

export type ChartExamples = {
  countByModel: ReadonlyMap<string, number>
  search: { category?: Array<CategoryKey>; models: Array<string> }
}

export function chartExamples(
  posts: ReadonlyMap<string, ModelPosts> | undefined,
  modelIds: ReadonlyArray<string>,
  categories: ReadonlyArray<CategoryKey>,
): ChartExamples | undefined {
  const models = [...new Set(modelIds)].filter((id) => posts?.has(id))

  if (posts == null || models.length === 0) return undefined

  const withPosts = categories.filter((category) =>
    models.some((id) => posts.get(id)!.categories.has(category)),
  )

  return {
    countByModel: new Map(models.map((id) => [id, posts.get(id)!.posts.size])),
    search: { category: withPosts.length > 0 ? withPosts : undefined, models },
  }
}

/**
 * The models the examples filter offers. With chips open that is the models with posts under
 * any of them, plus any already picked, so a pick from another chip can still be seen and
 * removed. With none open it is every model.
 */
export function filterOptions<Option extends { model: string }>(
  options: ReadonlyArray<Option>,
  posts: ReadonlyMap<string, ModelPosts>,
  categories: ReadonlyArray<CategoryKey>,
  picked: ReadonlyArray<string>,
): Array<Option> {
  if (categories.length === 0) return [...options]

  return options.filter(
    ({ model }) =>
      categories.some((category) => posts.get(model)?.categories.has(category) === true) ||
      picked.includes(model),
  )
}

export const EXAMPLE_SORTS = ["newest", "liked"] as const

export type ExampleSort = (typeof EXAMPLE_SORTS)[number]

export function isExampleSort(value: unknown): value is ExampleSort {
  return EXAMPLE_SORTS.some((sort) => sort === value)
}

type SortablePost = Pick<ModelExamples["order"][number], "postedAt" | "score">

/** Posts newest first, or most liked first. */
export function sortPosts<Post extends SortablePost>(
  posts: ReadonlyArray<Post>,
  sort: ExampleSort,
): Array<Post> {
  return posts.toSorted((left, right) =>
    sort === "liked"
      ? right.score - left.score
      : Date.parse(right.postedAt) - Date.parse(left.postedAt),
  )
}

export type ExamplesSearch = {
  /** The open chips in the order they were picked; absent, every subject is shown. */
  category?: Array<CategoryKey>
  models?: Array<string>
  sort?: ExampleSort
}

/** The link's models by their current ids, without the ones no post is about. */
export function pickedModels(examples: ModelExamples | null, { models = [] }: ExamplesSearch) {
  const ids = new Set(examples?.models.map((model) => model.id))
  const current = new Map(examples?.models.map((model) => [model.formerId, model.id]))

  return [
    ...new Set(models.map((id) => (ids.has(id) ? id : current.get(id))).filter((id) => id != null)),
  ]
}

/** The groups with posts about any picked model, or every group with posts when none is picked. */
export function groupsAbout(examples: ModelExamples | null, picked: ReadonlyArray<string>) {
  return (examples?.groups ?? []).filter(
    (group) =>
      group.posts.length > 0 &&
      (picked.length === 0 || group.models.some((model) => picked.includes(model))),
  )
}

/**
 * The page's sections for a search, each with its posts in order. Every model's posts are sorted
 * together, so a new post never waits below another model's old ones.
 */
export function exampleSections(examples: ModelExamples | null, search: ExamplesSearch) {
  const open = search.category ?? []
  const groups = groupsAbout(examples, pickedModels(examples, search))
  const order = new Map(examples?.order.map((post) => [post.id, post]))

  return CATEGORY_GRAPHS.flatMap((graph) => {
    if (open.length > 0 && !open.includes(graph.key)) return []
    const own = groups.filter((group) => group.category === graph.key)
    if (own.length === 0) return []
    const posts = own.flatMap((group) =>
      group.posts.flatMap((id) => {
        const post = order.get(id)
        return post ? [{ ...post, group }] : []
      }),
    )

    return [{ graph, posts: sortPosts(posts, search.sort ?? "newest") }]
  })
}

const WIDEST_ROW_OF_CARDS = 8
const ROWS_ABOVE_THE_CUT = 2
/** How many of a section's cards the server draws: more than fit above its "Show more". */
export const FIRST_CARDS = WIDEST_ROW_OF_CARDS * (ROWS_ABOVE_THE_CUT + 1)

/** The posts the page opens with, by id. */
export function openingPosts(examples: ModelExamples | null, search: ExamplesSearch) {
  return new Set(
    exampleSections(examples, search).flatMap(({ posts }) =>
      posts.slice(0, FIRST_CARDS).map((post) => post.id),
    ),
  )
}
