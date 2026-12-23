import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import type { ModelExamples } from "#/server/api"
import type { CategoryKey } from "#/ui/lib/category-graphs"

import { CATEGORY_GRAPHS } from "#/ui/lib/category-graphs"
import {
  chartExamples,
  exampleSections,
  filterOptions,
  FIRST_CARDS,
  openingPosts,
  pickedModels,
  postsByModel,
  sortPosts,
} from "#/ui/lib/examples"

const MODELS = ["alpha", "beta", "gamma", "delta", "epsilon"]
const CATEGORIES = CATEGORY_GRAPHS.slice(0, 3).map((graph) => graph.key)

type Group = Omit<ModelExamples["groups"][number], "label">

function examples(groups: Array<Group>): ModelExamples {
  return {
    groups: groups.map((group) => ({ ...group, label: group.models.join(" vs ") })),
    order: [...new Set(groups.flatMap((group) => group.posts))].map((id) => ({
      id,
      postedAt: new Date(Number(id) * 1000).toISOString(),
      score: (Number(id) * 7) % 11,
    })),
    models: MODELS.map((id) => ({
      id,
      name: id,
      vendor: null,
      releaseDate: null,
      hue: null,
      best: {},
      formerId: `${id}-former`,
    })),
    logos: {},
  }
}

/** Small pools of models, categories and posts, so groups share them and overlap. */
const groupsArbitrary = fc.array(
  fc.record({
    category: fc.constantFrom(...CATEGORIES),
    models: fc.subarray(MODELS, { minLength: 1 }),
    posts: fc.array(fc.constantFrom("1", "2", "3", "4", "5", "6")),
  }),
)

const openChips = fc.uniqueArray(fc.constantFrom<CategoryKey>(...CATEGORIES))

describe("chart examples", () => {
  it.prop([groupsArbitrary])(
    "counts each model's distinct posts across its groups, and only groups with posts",
    (groups) => {
      const byModel = postsByModel(examples(groups))

      for (const model of MODELS) {
        const listing = groups.filter(
          (group) => group.posts.length > 0 && group.models.includes(model),
        )

        expect(byModel.has(model)).toBe(listing.length > 0)
        if (listing.length === 0) continue
        expect(byModel.get(model)?.posts).toEqual(new Set(listing.flatMap((group) => group.posts)))
        expect(byModel.get(model)?.categories).toEqual(
          new Set(listing.map((group) => group.category)),
        )
      }
    },
  )

  it.prop([groupsArbitrary, fc.array(fc.constantFrom(...MODELS, "unknown")), openChips])(
    "leads only to charted models that have posts, once each and in chart order",
    (groups, charted, open) => {
      const posts = postsByModel(examples(groups))
      const result = chartExamples(posts, charted, open)
      const withPosts = [...new Set(charted)].filter((id) => posts.has(id))

      // While X is unreachable there are no posts, so nothing leads to examples.
      expect(postsByModel(null).size).toBe(0)
      expect(chartExamples(undefined, charted, open)).toBeUndefined()

      if (withPosts.length === 0) {
        expect(result).toBeUndefined()
        return
      }
      expect(result?.search.models).toEqual(withPosts)
      expect(result?.countByModel).toEqual(
        new Map(withPosts.map((id) => [id, posts.get(id)!.posts.size])),
      )
      // An open chip carries over, in order, only when one of the models has posts under it.
      const carried = open.filter((tab) =>
        withPosts.some((id) => posts.get(id)!.categories.has(tab)),
      )
      expect(result?.search.category).toEqual(carried.length > 0 ? carried : undefined)
    },
  )
})

describe("the examples filter", () => {
  const options = MODELS.map((model) => ({ model }))

  it.prop([groupsArbitrary, fc.subarray(MODELS)])(
    "offers every model with no category picked",
    (groups, picked) => {
      expect(filterOptions(options, postsByModel(examples(groups)), [], picked)).toEqual(options)
    },
  )

  it.prop([
    groupsArbitrary,
    fc.uniqueArray(fc.constantFrom<CategoryKey>(...CATEGORIES), { minLength: 1 }),
    fc.subarray(MODELS),
  ])(
    "offers the models with posts under any open chip, and keeps every pick so it can be removed",
    (groups, open, picked) => {
      const offered = filterOptions(options, postsByModel(examples(groups)), open, picked)
      // A group with no posts doesn't put its model on the chip.
      const postedInTab = (model: string) =>
        groups.some(
          (group) =>
            open.includes(group.category) && group.models.includes(model) && group.posts.length > 0,
        )

      expect(offered.map(({ model }) => model)).toEqual(
        MODELS.filter((model) => picked.includes(model) || postedInTab(model)),
      )
    },
  )
})

describe("the examples page's sections", () => {
  const manyPosts = fc.array(
    fc.record({
      category: fc.constantFrom(...CATEGORIES),
      models: fc.subarray(MODELS, { minLength: 1 }),
      posts: fc.uniqueArray(fc.nat({ max: 90 }).map(String), { maxLength: 60 }),
    }),
    { maxLength: 6 },
  )
  const searches = fc.record({
    category: fc.option(openChips, { nil: undefined }),
    models: fc.option(
      fc.array(fc.constantFrom(...MODELS, ...MODELS.map((id) => `${id}-former`), "unknown")),
      { nil: undefined },
    ),
    sort: fc.constantFrom("newest" as const, "liked" as const, undefined),
  })

  it.prop([manyPosts, searches])(
    "opens with every section's first cards, and nothing the page doesn't draw at first",
    (groups, search) => {
      const page = examples(groups)
      const opening = openingPosts(page, search)
      const first = exampleSections(page, search).flatMap(({ posts }) =>
        posts.slice(0, FIRST_CARDS).map((post) => post.id),
      )

      expect(opening).toEqual(new Set(first))
    },
  )

  it.prop([manyPosts, searches])(
    "lists every post of the open chips about a picked model, under its current or former id",
    (groups, search) => {
      const page = examples(groups)
      const picked = [
        ...new Set((search.models ?? []).map((id) => id.replace("-former", ""))),
      ].filter((id) => id !== "unknown")
      const open = search.category ?? []
      const expected = groups
        .filter((group) => open.length === 0 || open.includes(group.category))
        .filter((group) => picked.length === 0 || group.models.some((id) => picked.includes(id)))
        .flatMap((group) => group.posts.map((id) => `${group.category}:${id}`))
      const listed = exampleSections(page, search).flatMap(({ graph, posts }) =>
        posts.map((post) => `${graph.key}:${post.id}`),
      )

      expect(pickedModels(page, search)).toEqual(picked)
      expect(listed.toSorted()).toEqual(expected.toSorted())
    },
  )
})

const sortable = fc.record({
  id: fc.uuid(),
  postedAt: fc.date({ noInvalidDate: true }).map((date) => date.toISOString()),
  score: fc.nat(),
})

const byId = (posts: Array<{ id: string }>) => posts.toSorted((a, b) => a.id.localeCompare(b.id))

describe("sortPosts", () => {
  it.prop([fc.array(sortable)])("puts the newest post first, whoever posted it", (posts) => {
    const sorted = sortPosts(posts, "newest")
    const times = sorted.map((post) => Date.parse(post.postedAt))

    expect(byId(sorted)).toEqual(byId(posts))
    expect(times).toEqual(times.toSorted((a, b) => b - a))
  })

  it.prop([fc.array(sortable)])("puts the highest score first", (posts) => {
    const sorted = sortPosts(posts, "liked")
    const scores = sorted.map((post) => post.score)

    expect(byId(sorted)).toEqual(byId(posts))
    expect(scores).toEqual(scores.toSorted((a, b) => b - a))
  })
})
