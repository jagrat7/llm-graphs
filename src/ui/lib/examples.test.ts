import { describe, expect, it } from "vitest"

import type { ModelExamples } from "#/server/api"

import { chartExamples, postsByModel } from "#/ui/lib/examples"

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
