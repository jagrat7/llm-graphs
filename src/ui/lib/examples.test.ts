import { describe, expect, it } from "vitest"

import type { ModelExamples } from "#/server/api"

import { chartExamples, filterOptions, postsByModel, sortPosts } from "#/ui/lib/examples"

function examples(groups: Array<Omit<ModelExamples["groups"][number], "label">>): ModelExamples {
  return {
    groups: groups.map((group) => ({ ...group, label: group.models.join(" vs ") })),
    posts: [],
    dropped: [],
    models: [],
  }
}

const posts = postsByModel(
  examples([
    { category: "coding", models: ["alpha"], posts: ["1", "2"] },
    { category: "image", models: ["alpha", "beta"], posts: ["2", "3"] },
    { category: "chat", models: ["gamma"], posts: [] },
  ]),
)

describe("chart examples", () => {
  it("counts each model's distinct posts across its groups", () => {
    expect(posts.get("alpha")?.posts.size).toBe(3)
    expect(posts.get("beta")?.posts.size).toBe(2)
    expect(posts.has("gamma")).toBe(false)
  })

  it("has nothing while X is unreachable", () => {
    expect(postsByModel(null).size).toBe(0)
    expect(chartExamples(undefined, ["alpha"], "coding")).toBeUndefined()
  })

  it("leads only to charted models that have posts, once each", () => {
    expect(chartExamples(posts, ["alpha", "alpha", "beta", "gamma"], null)).toEqual({
      countByModel: new Map([
        ["alpha", 3],
        ["beta", 2],
      ]),
      search: { category: undefined, models: ["alpha", "beta"] },
    })
    expect(chartExamples(posts, ["gamma", "delta"], "coding")).toBeUndefined()
  })

  it("keeps the graph's category only when one of the models has posts in it", () => {
    expect(chartExamples(posts, ["beta"], "image")?.search.category).toBe("image")
    expect(chartExamples(posts, ["beta"], "coding")?.search.category).toBeUndefined()
  })
})

const ids = (offered: ReadonlyArray<{ model: string }>) => offered.map(({ model }) => model)

describe("the examples filter", () => {
  const options = ["alpha", "beta", "gamma", "delta"].map((model) => ({ model }))

  it("offers every model with no category picked", () => {
    expect(ids(filterOptions(options, posts, undefined, []))).toEqual([
      "alpha",
      "beta",
      "gamma",
      "delta",
    ])
  })

  it("offers only the models with posts in the picked category", () => {
    expect(ids(filterOptions(options, posts, "coding", []))).toEqual(["alpha"])
    expect(ids(filterOptions(options, posts, "image", []))).toEqual(["alpha", "beta"])
    // A group with no posts doesn't put its model on the tab.
    expect(ids(filterOptions(options, posts, "chat", []))).toEqual([])
  })

  it("keeps a pick from another category, so it can be removed", () => {
    expect(ids(filterOptions(options, posts, "coding", ["beta", "delta"]))).toEqual([
      "alpha",
      "beta",
      "delta",
    ])
  })
})

function dated(id: string, postedAt: string, score: number, source: "x" | "hn") {
  return {
    post:
      source === "hn"
        ? { id, source, postedAt, points: score }
        : { id, source, postedAt, likes: score },
  }
}

describe("sortPosts", () => {
  const entries = [
    dated("old", "2026-09-01T00:00:00.000Z", 5_000, "x"),
    dated("new", "2026-11-30T00:00:00.000Z", 50, "x"),
    dated("show-hn", "2026-11-01T00:00:00.000Z", 320, "hn"),
  ]
  const order = (sorted: typeof entries) => sorted.map((entry) => entry.post.id)

  it("puts the newest post first, whoever posted it", () => {
    expect(order(sortPosts(entries, "newest"))).toEqual(["new", "show-hn", "old"])
  })

  it("puts the most liked first, counting Hacker News points as likes", () => {
    expect(order(sortPosts(entries, "liked"))).toEqual(["old", "show-hn", "new"])
  })
})
