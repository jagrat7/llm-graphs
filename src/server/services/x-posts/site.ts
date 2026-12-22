import { MIN_LIKES, MIN_TEXT_LIKES } from "#/packages/contracts"

import { fetchOk } from "../providers/utils"
import {
  leadMedia,
  wordsOnly,
  type PostContent,
  type Source,
  type XPost,
  type XPostBody,
} from "./post"
import type { Release } from "./releases"

/** An image of a post that Jev can look at. */
export type Preview = {
  label: string
  photo: boolean
  /** Whether the gallery opens it. A separate quote's can establish credit, but shows no evidence. */
  gallery: boolean
  /** Whether the post can't be judged fairly when this doesn't load. */
  needed: boolean
  width: number
  height: number
  /** Each size its site serves, smallest first, with the longest side that size fits in. */
  sizes: ReadonlyArray<readonly [url: string, longest: number]>
  /** The image at one of those sizes, or null when it isn't one to show. */
  load: (url: string) => Promise<Buffer | null>
}

/** A loaded post as discovery judges it, whichever site it's on. */
export type Candidate = {
  id: string
  source: Source
  url: string
  author: string
  /** The author block list's names for its poster: a handle or DID in its link, say. */
  authorKey: string
  authorHandle: string | null
  postedAt: string
  /** Likes or points, and the fewest of them it needs. */
  score: number
  minimum: number
  /** What it says, when that's all it has to show. */
  words: string | null
  /** Everything it says in words: its text, a quoted post's and its media's alt text. */
  text: string
  /** Its cover's description, when its site gives one. */
  alt: string | null
  /** What Jev reads about it. */
  description: string
  /** Those the gallery opens first. With neither these nor words, it has nothing to show. */
  previews: ReadonlyArray<Preview>
  /** Whether it has a clip to play, or a site that may have one. */
  plays: boolean
  /** The page's copy, its cover described by `alt` when its site gives no description. */
  copy: (alt: string) => Promise<PostContent | null>
}

/** A post someone linked or a search found, not loaded yet. */
export type Lead = {
  /** X's numeric id, a Bluesky post's record key, or `hn:` and an item id. */
  id: string
  source: Source
  url: string
  load: () => Promise<Candidate>
}

/** A kept post, as a refresh loads it again. */
export type Stored = { id: string; url: string; alt: string; content: PostContent | null }

export type Outcome =
  | { kind: "loaded"; content: PostContent }
  | { kind: "gone"; error: string }
  | { kind: "failed"; error: string }

/** Everything discovery and the refresh need to know about a site posts come from. */
export type Site = {
  /** What reports call it. */
  name: string
  /** The post an id or a link means, however it's written, or null when it isn't this site's. */
  lead: (input: string) => Lead | null
  /**
   * How many searches a run may make of it, or null when they're free. A run asks a free site every
   * query, and one with an allowance only until a query finds enough posts.
   */
  allowance: number | null
  /** The time from one search to the next. */
  gapMs: number
  /** The ways to ask it for a release's posts, best first. */
  queries: (release: Release, now: number) => ReadonlyArray<string>
  /** The posts since a time that are worth a look: one still short of its likes is left for later. */
  search: (query: string, since: number) => Promise<ReadonlyArray<Lead>>
  /**
   * Loads kept posts again, in whatever batches the site takes. A post the site refused to answer
   * for has no outcome.
   */
  reload: (posts: ReadonlyArray<Stored>) => Promise<ReadonlyMap<string, Outcome>>
}

export function chunks<T>(items: ReadonlyArray<T>, size: number) {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size),
  )
}

/**
 * A post a batch answer left out is gone, unless the answer held it in a shape this build can't
 * read, or held something it couldn't tell apart, which might have been it.
 */
export function missing(site: string, unreadable: boolean, unidentified: number): Outcome {
  if (unreadable)
    return {
      kind: "failed",
      error: `${site} answered with this post in a shape this build can't read`,
    }
  if (unidentified > 0)
    return {
      kind: "failed",
      error: `${site} answered with ${unidentified} posts this build can't read`,
    }
  return { kind: "gone", error: `${site} no longer answers with this post` }
}

function describeMedia(post: XPostBody) {
  const media = post.media
    .map((item) => `${item.kind}${item.alt ? ` alt="${item.alt.slice(0, 200)}"` : ""}`)
    .join("; ")
  return media || "none"
}

function describe(post: XPost, site: string) {
  const words = wordsOnly(post)
  const lines = [
    `${site} post, a candidate for a gallery of real AI model outputs.`,
    `author: @${post.author.handle} (${post.author.name})`,
    `posted: ${post.postedAt.slice(0, 10)}  likes: ${post.likes}`,
    `media: ${describeMedia(post)}`,
    `text: """${words ?? post.text.slice(0, 1200)}"""`,
  ]
  if (post.quote && words == null) {
    lines.push(
      `It quotes a post by @${post.quote.author.handle} (${post.quote.author.name}), shown inside it.`,
      `quoted media: ${describeMedia(post.quote)}`,
      `quoted text: """${post.quote.text.slice(0, 1200)}"""`,
    )
  }
  return lines.join("\n")
}

async function loadMedia(url: string) {
  const response = await fetchOk("Post media", url, { timeoutMs: 10_000 })
  return Buffer.from(await response.arrayBuffer())
}

/** The cover of each attachment the gallery opens, then a separate quote's first. */
function previewsOf(post: XPost, sizes: (previewUrl: string) => Preview["sizes"]) {
  const preview = (item: XPostBody["media"][number], rest: Pick<Preview, "label" | "gallery">) => ({
    ...rest,
    photo: item.kind === "photo",
    width: item.width,
    height: item.height,
    sizes: sizes(item.previewUrl),
    load: loadMedia,
  })
  const quoted = post.media.length > 0 ? post.quote?.media[0] : undefined
  return [
    ...leadMedia(post).map((item, index) => ({
      ...preview(item, {
        label: `gallery ${item.kind === "photo" ? "photo" : "poster"} ${index + 1}${post.media.length > 0 ? "" : " (quoted post)"}`,
        gallery: true,
      }),
      needed: index === 0,
    })),
    ...(quoted
      ? [
          {
            ...preview(quoted, { label: "quoted post (context only)", gallery: false }),
            needed: false,
          },
        ]
      : []),
  ]
}

/** What X's and Bluesky's posts have in common, as both sites' posts have one shape. */
export function socialCandidate(
  post: XPost,
  site: { called: string; sizes: (previewUrl: string) => Preview["sizes"] } & Pick<
    Candidate,
    "authorKey" | "authorHandle" | "copy"
  >,
): Candidate {
  const { called, sizes, ...own } = site
  const lead = leadMedia(post)
  return {
    ...own,
    id: post.id,
    source: post.source,
    url: post.url,
    author: post.author.handle,
    postedAt: post.postedAt,
    score: post.likes,
    minimum: lead.length > 0 ? MIN_LIKES : MIN_TEXT_LIKES,
    words: wordsOnly(post),
    text: [post, ...(post.quote ? [post.quote] : [])]
      .flatMap((body) => [body.text, ...body.media.map((item) => item.alt ?? "")])
      .join("\n"),
    alt: lead[0]?.alt ?? null,
    description: describe(post, called),
    previews: previewsOf(post, sizes),
    plays: lead.some((item) => item.kind === "video" && item.videoUrl != null),
  }
}
