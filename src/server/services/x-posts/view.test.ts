import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import type { ExampleCategory } from "./examples"
import { shownPosts, type KeptPost } from "./shown"
import type { PostContent } from "./store"
import { buildPayload } from "./view"

const MODELS = ["veo-3-1", "kling-2-5", "sora-2"]
const CATEGORIES: Array<ExampleCategory> = ["video", "image", "coding"]

function content(post: KeptPost): PostContent {
  if (post.source === "hn") {
    return {
      source: "hn",
      id: post.id,
      url: post.url,
      site: "https://example.com",
      title: "",
      text: "",
      author: post.authorKey,
      postedAt: post.foundAt,
      points: post.score,
      comments: 0,
      cover: { url: "https://example.com/cover.png", width: 1200, height: 630, alt: post.alt },
    }
  }
  return {
    source: post.source,
    id: post.id,
    url: post.url,
    author: { name: post.authorKey, handle: post.authorKey, avatarUrl: "" },
    text: "",
    postedAt: post.foundAt,
    likes: post.score,
    media: [],
  }
}

const postsArb = fc
  .array(
    fc.record({
      source: fc.constantFrom("x", "x", "bluesky", "hn"),
      authorKey: fc.constantFrom("maker", "did:plc:artist", "hn:alstonite", "someone", "other"),
      model: fc.constantFrom(...MODELS),
      category: fc.constantFrom(...CATEGORIES),
      score: fc.integer({ min: 0, max: 30 }),
    }),
    { maxLength: 120, size: "max" },
  )
  .map((posts) =>
    posts.map((post, index) => {
      const kept: KeptPost = {
        ...post,
        id: post.source === "hn" ? `hn:${index}` : String(index),
        url: `https://x.com/${post.authorKey}/status/${index}`,
        authorHandle: null,
        modelName: `${post.model} name`,
        alt: "",
        pOutput: 0.9,
        foundAt: "2026-11-30T00:00:00.000Z",
        ownCover: null,
        quotedCover: null,
      }
      return { ...kept, content: content(kept) }
    }),
  )

const scenarioArb = postsArb.chain((posts) =>
  fc.record({
    posts: fc.constant(posts),
    blocks: fc.record({
      posts: fc.subarray(
        posts.map((post) => post.id),
        { maxLength: Math.min(posts.length, 6) },
      ),
      authors: fc.subarray(["maker", "Someone"], { maxLength: 1 }),
    }),
  }),
)

describe("buildPayload", () => {
  it.prop([scenarioArb])(
    "lists every post it shows in exactly one group, and only posts it shows",
    ({ posts, blocks }) => {
      const payload = buildPayload(posts, blocks)
      const ids = payload.posts.map((post) => post.id)
      expect(payload.groups.flatMap((group) => group.posts).toSorted()).toEqual(ids.toSorted())
    },
  )

  it.prop([scenarioArb])(
    "shows the posts shownPosts picks, grouped by model and category in the order shown",
    ({ posts, blocks }) => {
      const shown = shownPosts(posts, blocks)
      const payload = buildPayload(posts, blocks)
      expect(payload.posts).toEqual(shown.map((post) => post.content))

      const keys = payload.groups.map((group) => `${group.category}:${group.models.join(",")}`)
      expect(new Set(keys).size).toBe(keys.length)
      for (const group of payload.groups) {
        expect(group.models).toHaveLength(1)
        const members = shown.filter(
          (post) => post.category === group.category && post.model === group.models[0],
        )
        expect(group.posts).toEqual(members.map((post) => post.id))
        expect(group.label).toBe(members[0]?.modelName)
      }
    },
  )
})
