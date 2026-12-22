import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import { KEEP_OFF_X, KEEP_PER_AUTHOR, KEEP_PER_MODEL } from "#/packages/contracts"

import type { ExampleCategory } from "./examples"
import { blocklist, shownPosts, type BlockLists, type KeptPost } from "./shown"

const MODELS = ["veo-3-1", "kling-2-5"]
const CATEGORIES: Array<ExampleCategory> = ["video", "image"]
const PROLIFIC = ["maker", "did:plc:artist", "hn:alstonite"]
const OCCASIONAL = Array.from({ length: 12 }, (_, index) => `author${index}`)
const AUTHORS = [...PROLIFIC, ...OCCASIONAL]
const HANDLES = ["Artist.bsky.social", "Mirror.xmirror.bot", "news.extwitter.link"]

const groupOf = (post: KeptPost) => `${post.category}:${post.model}`
const authorOf = (post: KeptPost) => `${groupOf(post)}:${post.authorKey}`

/** Likes and points off X run far below X likes, as they do on the sites. */
const XScore = fc.integer({ min: 0, max: 40 })
const offXScore = fc.integer({ min: 0, max: 12 })

/** Mostly a cover of its own; now and then one that another post attaches or quotes. */
const COVERS = {
  shared: fc.oneof(
    { weight: 6, arbitrary: fc.constant(null) },
    fc.record({ cover: fc.constantFrom("dunk", "race"), attached: fc.boolean() }),
  ),
}

/** Few models and categories, a few prolific authors and few distinct scores, so every cap and tie comes up. */
const postsArb = fc
  .array(
    fc
      .oneof(
        { weight: 3, arbitrary: fc.record({ source: fc.constant("x"), score: XScore }) },
        fc.record({ source: fc.constantFrom("bluesky", "hn"), score: offXScore }),
      )
      .chain((ranking) =>
        fc.record({
          source: fc.constant(ranking.source),
          score: fc.constant(ranking.score),
          authorKey: fc.oneof(fc.constantFrom(...PROLIFIC), fc.constantFrom(...OCCASIONAL)),
          authorHandle: fc.oneof(
            { weight: 8, arbitrary: fc.constant(null) },
            fc.constantFrom(...HANDLES),
          ),
          model: fc.constantFrom(...MODELS),
          category: fc.constantFrom(...CATEGORIES),
          ...COVERS,
        }),
      ),
    { maxLength: 160, size: "max" },
  )
  .map((posts) =>
    posts.map(
      ({ shared, ...post }, index): KeptPost => ({
        ...post,
        ownCover: shared ? (shared.attached ? shared.cover : null) : `cover${index}`,
        quotedCover: shared?.cover ?? null,
        id: String(index),
        url: `https://x.com/${post.authorKey}/status/${index}`,
        modelName: post.model,
        alt: "",
        pOutput: 0.9,
        foundAt: "2026-11-30T00:00:00.000Z",
      }),
    ),
  )

const scenarioArb = postsArb.chain((posts) =>
  fc.record({
    posts: fc.constant(posts),
    lists: fc.record({
      posts: fc.subarray(
        posts.map((post) => post.id),
        { maxLength: Math.min(posts.length, 8) },
      ),
      authors: fc
        .subarray([...AUTHORS, ...HANDLES], { maxLength: 3 })
        .chain((authors) =>
          fc.tuple(...authors.map((author) => fc.mixedCase(fc.constant(author)))),
        ),
    }),
  }),
)

function tally(posts: ReadonlyArray<KeptPost>, key: (post: KeptPost) => string) {
  const counts = new Map<string, number>()
  for (const post of posts) counts.set(key(post), (counts.get(key(post)) ?? 0) + 1)
  return counts
}

const coverOf = (post: KeptPost) => post.ownCover ?? post.quotedCover

/** Posts not blocked, most liked first; equal scores keep their order. */
function unblocked(posts: ReadonlyArray<KeptPost>, lists: BlockLists) {
  const blocked = blocklist(lists)
  return posts.filter((post) => !blocked.hides(post)).toSorted((a, b) => b.score - a.score)
}

/** The unblocked posts, less each that only quotes media shown by the post it's from or a better liked one. */
function eligible(posts: ReadonlyArray<KeptPost>, lists: BlockLists) {
  const ranked = unblocked(posts, lists)
  return ranked.filter((post, index) => {
    if (post.ownCover != null || post.quotedCover == null) return true
    const attached = ranked.some((other) => other.ownCover === post.quotedCover)
    return !attached && !ranked.slice(0, index).some((other) => coverOf(other) === coverOf(post))
  })
}

describe("shownPosts", () => {
  it.prop([scenarioArb])(
    "never shows a blocked post or author, whatever the case of the block",
    ({ posts, lists }) => {
      const authors = new Set(lists.authors.map((author) => author.toLowerCase()))
      const mirror = /\.xmirror\.bot$|\.extwitter\.link$/i
      for (const post of shownPosts(posts, lists)) {
        expect(lists.posts).not.toContain(post.id)
        expect(authors.has(post.authorKey.toLowerCase())).toBe(false)
        if (post.authorHandle != null) {
          expect(authors.has(post.authorHandle.toLowerCase())).toBe(false)
          expect(post.authorHandle).not.toMatch(mirror)
        }
      }
    },
  )

  it.prop([scenarioArb])(
    "shows at most 24 posts per model and category, and at most 4 of them per author",
    ({ posts, lists }) => {
      const shown = shownPosts(posts, lists)
      expect(new Set(shown).size).toBe(shown.length)
      for (const count of tally(shown, groupOf).values()) expect(count).toBeLessThanOrEqual(24)
      for (const count of tally(shown, authorOf).values()) expect(count).toBeLessThanOrEqual(4)
    },
  )

  it.prop([scenarioArb])(
    "shows a quoted video once, from the post that attached it when it's kept, and every post attaching its own",
    ({ posts, lists }) => {
      const quoting = shownPosts(posts, lists).filter((post) => post.ownCover == null)
      const covers = quoting.map((post) => post.quotedCover)
      expect(new Set(covers).size).toBe(covers.length)
      const attached = unblocked(posts, lists).map((post) => post.ownCover)
      for (const cover of covers) expect(attached).not.toContain(cover)

      const own = posts.filter((post) => post.ownCover != null)
      expect(shownPosts(own, lists)).toEqual(
        shownPosts(
          own.map((post, index) => ({ ...post, ownCover: String(index) })),
          lists,
        ).map((post) => posts.find((other) => other.id === post.id)),
      )
    },
  )

  it.prop([scenarioArb])(
    "lists the posts it shows most liked first, equal scores in the order they came",
    ({ posts, lists }) => {
      const shown = shownPosts(posts, lists)
      for (const [left, right] of shown.slice(1).map((post, index) => [shown[index], post])) {
        if (!left || !right) continue
        expect(left.score).toBeGreaterThanOrEqual(right.score)
        if (left.score === right.score)
          expect(posts.indexOf(left)).toBeLessThan(posts.indexOf(right))
      }
    },
  )

  it.prop([scenarioArb])(
    "leaves out a post only when its model and category, or its author there, is full",
    ({ posts, lists }) => {
      const shown = shownPosts(posts, lists)
      const kept = new Set(shown)
      const groups = tally(shown, groupOf)
      const authors = tally(shown, authorOf)
      for (const post of eligible(posts, lists).filter((candidate) => !kept.has(candidate))) {
        const full =
          groups.get(groupOf(post)) === KEEP_PER_MODEL ||
          authors.get(authorOf(post)) === KEEP_PER_AUTHOR
        expect(full).toBe(true)
      }
    },
  )

  it.prop([scenarioArb])(
    "always shows each model and category's 3 best posts off X, and passes over a post for a less liked one only to make room for them",
    ({ posts, lists }) => {
      const ranked = eligible(posts, lists)
      const kept = new Set(shownPosts(posts, lists))
      const offX = ranked.filter((post) => post.source !== "x")
      const reserved = new Set(
        [...new Set(offX.map(groupOf))].flatMap((group) =>
          offX.filter((post) => groupOf(post) === group).slice(0, KEEP_OFF_X),
        ),
      )
      for (const post of reserved) expect(kept.has(post)).toBe(true)

      const authors = tally([...kept], authorOf)
      for (const [index, left] of ranked.entries()) {
        if (kept.has(left) || authors.get(authorOf(left)) === KEEP_PER_AUTHOR) continue
        const below = ranked
          .slice(index + 1)
          .filter((post) => kept.has(post) && groupOf(post) === groupOf(left))
        for (const post of below) expect(reserved.has(post)).toBe(true)
      }
    },
  )
})
