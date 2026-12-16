import { queryOptions } from "@tanstack/react-query"

import type { CategoryKey } from "#/ui/lib/category-graphs"

import { api, type ModelExamples } from "#/server/api"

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

type SortablePost = { postedAt: string } & (
  | { source: "hn"; points: number }
  | { source: "x" | "bluesky"; likes: number }
)

const scoreOf = (post: SortablePost) => (post.source === "hn" ? post.points : post.likes)

/** Posts newest first, or most liked first, with Hacker News points counted as likes. */
export function sortPosts<Entry extends { post: SortablePost }>(
  entries: ReadonlyArray<Entry>,
  sort: ExampleSort,
): Array<Entry> {
  return entries.toSorted(({ post: left }, { post: right }) =>
    sort === "liked"
      ? scoreOf(right) - scoreOf(left)
      : Date.parse(right.postedAt) - Date.parse(left.postedAt),
  )
}
