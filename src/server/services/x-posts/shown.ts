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
  /** The first picture or video cover attached to it, null for none and for a Hacker News story. */
  ownCover: string | null
  /** The same for the post it quotes. The page shows it when the post attaches nothing itself. */
  quotedCover: string | null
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
 * One post per picture or video: of a post and those quoting it for its video, the one that
 * attached it, else the first.
 */
function withoutRepeats<Post extends KeptPost>(ranked: ReadonlyArray<Post>) {
  const showing = new Map<string, Post>()
  for (const post of ranked) {
    const cover = post.ownCover ?? post.quotedCover
    if (cover == null) continue
    const held = showing.get(cover)
    if (!held || (held.ownCover == null && post.ownCover != null)) showing.set(cover, post)
  }
  return ranked.filter((post) => {
    const cover = post.ownCover ?? post.quotedCover
    return cover == null || showing.get(cover) === post
  })
}

/**
 * The posts the page shows: most liked first, capped per model and per author, blocked ones and
 * repeats of the same video left out. A few of each model and category's places go to the best posts off X first.
 */
export function shownPosts<Post extends KeptPost>(
  posts: ReadonlyArray<Post>,
  lists: BlockLists,
): Array<Post> {
  const blocked = blocklist(lists)
  const ranked = withoutRepeats(
    posts
      .toSorted((left, right) => right.score - left.score)
      .filter((post) => !blocked.hides(post)),
  )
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
