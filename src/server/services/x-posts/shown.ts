import { KEEP_OFF_X, KEEP_PER_AUTHOR, KEEP_PER_MODEL } from "#/packages/contracts"

import {
  BLOCKED_AUTHOR_PATTERNS,
  BLOCKED_AUTHORS,
  BLOCKED_POSTS,
  type ExampleCategory,
} from "./examples"

/** A kept post as the database lists it, without its content. */
export type KeptPost = {
  id: string
  url: string
  source: "x" | "bluesky" | "hn"
  authorKey: string
  authorHandle: string | null
  model: string
  modelName: string
  category: ExampleCategory
  alt: string
  pOutput: number
  score: number
  foundAt: string
}

export type BlockLists = { posts: ReadonlyArray<string>; authors: ReadonlyArray<string> }

export function blocklist(lists: BlockLists) {
  const authors = new Set(
    [...BLOCKED_AUTHORS, ...lists.authors].map((handle) => handle.toLowerCase()),
  )
  const hasAuthor = (handle: string) =>
    authors.has(handle.toLowerCase()) ||
    BLOCKED_AUTHOR_PATTERNS.some((pattern) => pattern.test(handle))

  const posts = new Set([...BLOCKED_POSTS, ...lists.posts])

  return {
    posts,
    hasAuthor,
    hides: (post: Pick<KeptPost, "id" | "authorKey" | "authorHandle">) =>
      posts.has(post.id) ||
      hasAuthor(post.authorKey) ||
      (post.authorHandle != null && hasAuthor(post.authorHandle)),
  }
}

/**
 * The posts the page shows: most liked first, capped per model and per author, blocked ones left
 * out. A few of each model and category's places go to the best posts off X first.
 */
/** What the page's caps read of a post. */
export type Rankable = Pick<
  KeptPost,
  "id" | "source" | "authorKey" | "authorHandle" | "model" | "category" | "score"
>

export function shownPosts<Post extends Rankable>(
  posts: ReadonlyArray<Post>,
  lists: BlockLists,
): Array<Post> {
  const blocked = blocklist(lists)
  const ranked = posts
    .toSorted((left, right) => right.score - left.score)
    .filter((post) => !blocked.hides(post))
  const kept = new Set<Post>()
  const perGroup = new Map<string, number>()
  const perAuthor = new Map<string, number>()
  const keep = (limit: number) => (post: Post) => {
    if (kept.has(post)) return
    const group = `${post.category}:${post.model}`
    const author = `${group}:${post.authorKey}`
    const fromGroup = perGroup.get(group) ?? 0
    const fromAuthor = perAuthor.get(author) ?? 0
    if (fromGroup >= limit || fromAuthor >= KEEP_PER_AUTHOR) return
    kept.add(post)
    perGroup.set(group, fromGroup + 1)
    perAuthor.set(author, fromAuthor + 1)
  }
  ranked.filter((post) => post.source !== "x").forEach(keep(KEEP_OFF_X))
  ranked.forEach(keep(KEEP_PER_MODEL))
  return ranked.filter((post) => kept.has(post))
}
