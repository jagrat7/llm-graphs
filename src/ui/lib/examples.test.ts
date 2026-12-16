import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import type { ModelExamples } from "#/server/api"
import type { CategoryKey } from "#/ui/lib/category-graphs"

import { CATEGORY_GRAPHS } from "#/ui/lib/category-graphs"
import { chartExamples, filterOptions, postsByModel, sortPosts } from "#/ui/lib/examples"

const MODELS = ["alpha", "beta", "gamma", "delta", "epsilon"]
const CATEGORIES = CATEGORY_GRAPHS.slice(0, 3).map((graph) => graph.key)

type Group = Omit<ModelExamples["groups"][number], "label">

function examples(groups: Array<Group>): ModelExamples {
  return {
    groups: groups.map((group) => ({ ...group, label: group.models.join(" vs ") })),
    posts: [],
    dropped: [],
    models: [],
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

const sortable = fc.record({
  post: fc.oneof(
    fc.record({
      id: fc.uuid(),
      source: fc.constant("hn" as const),
      postedAt: fc.date({ noInvalidDate: true }).map((date) => date.toISOString()),
      points: fc.nat(),
    }),
    fc.record({
      id: fc.uuid(),
      source: fc.constantFrom("x" as const, "bluesky" as const),
      postedAt: fc.date({ noInvalidDate: true }).map((date) => date.toISOString()),
      likes: fc.nat(),
    }),
  ),
})

describe("sortPosts", () => {
  it.prop([fc.array(sortable)])("puts the newest post first, whoever posted it", (entries) => {
    const sorted = sortPosts(entries, "newest")
    const times = sorted.map(({ post }) => Date.parse(post.postedAt))

    expect(sorted.toSorted((a, b) => a.post.id.localeCompare(b.post.id))).toEqual(
      entries.toSorted((a, b) => a.post.id.localeCompare(b.post.id)),
    )
    expect(times).toEqual(times.toSorted((a, b) => b - a))
  })

  it.prop([fc.array(sortable)])(
    "puts the most liked first, counting Hacker News points as likes",
    (entries) => {
      const sorted = sortPosts(entries, "liked")
      const likes = sorted.map(({ post }) => (post.source === "hn" ? post.points : post.likes))

      expect(sorted.toSorted((a, b) => a.post.id.localeCompare(b.post.id))).toEqual(
        entries.toSorted((a, b) => a.post.id.localeCompare(b.post.id)),
      )
      expect(likes).toEqual(likes.toSorted((a, b) => b - a))
    },
  )
})
