import { z } from "zod"

import { env } from "#/env"

import { sharedSourceCache } from "../cache/cache"
import { fetchOk } from "../providers/utils"
import {
  blueskyLink,
  resolveBlueskyHandle,
  blueskyPostRef,
  isBlueskyThumbnail,
  searchBluesky,
  THUMBNAIL_SIDE,
} from "./bluesky"
import {
  BLOCKED_AUTHOR_PATTERNS,
  BLOCKED_AUTHORS,
  BLOCKED_POSTS,
  BLOCKED_TEXT,
  type ExampleCategory,
  type ModelExamples,
} from "./examples"
import {
  hnItemId,
  hnItemUrl,
  hnKey,
  imageSize,
  loadHnPost,
  readHit,
  searchHn,
  type HnStory,
} from "./hn-posts"
import { fitImage } from "./fit-image"
import { fetchPublic } from "./public-fetch"
import { leadMedia, loadLinkedPost, type XPost, type XPostBody } from "./x-posts"

export type DiscoveryModel = {
  id: string
  name: string
  vendor: string | null
  releaseDate: string | null
  /**
   * The media its board scores, so its outputs file there whatever Jev calls them. Speech to text
   * and speech to speech count only for a model no language benchmark scores, as Gemini's posts
   * aren't transcripts or voice calls.
   */
  makes: "image" | "video" | "text-to-speech" | "speech-to-speech" | "speech-to-text" | null
}

/**
 * What a post's site counts it by. A Hacker News post stores `points`, not `likes`, so a build
 * from before Hacker News sets it aside in `unreadPosts` rather than show it as an X post.
 */
type Standing = { likes: number } | { source: "hn"; author: string; points: number }

export type DiscoveredPost = {
  url: string
  alt: string
  model: string
  modelName: string
  category: ExampleCategory
  pOutput: number
  foundAt: string
} & Standing

type RunSource = "search" | "submitted"

type DiscoveryState = {
  posts: Array<DiscoveredPost>
  /**
   * Posts this build can't read, such as one a newer build filed under a category this one
   * doesn't know. They are written back untouched, so rolling back never loses them.
   */
  unreadPosts?: Array<unknown>
  seen: Array<string>
  filters?: number
  blockedPosts: Array<string>
  blockedAuthors: Array<string>
  runs: Array<{
    at: string
    source: RunSource
    model?: string
    searches: number
    candidates: number
    screened: number
    accepted: number
    errors: number
  }>
}

export type DiscoveryReport = {
  searches: number
  candidates: number
  screened: number
  accepted: Array<DiscoveredPost>
  errors: Array<string>
}

const STATE_KEY = "llm-scores:x-posts:discovered:v1"
const STATE_TTL_SECONDS = 180 * 24 * 60 * 60
const MAX_SEEN = 20_000
const MAX_RUNS = 30
const DAY_MS = 24 * 60 * 60 * 1000

/** Firecrawl's free plan allows 500 searches a month. */
const DAILY_SEARCHES = 15
const SEARCH_GAP_MS = 7_000
/** Algolia allows 10,000 requests an hour; the gap keeps the searches polite all the same. */
const HN_SEARCH_GAP_MS = 1_000
const PHRASES = ["one-shot", '("built with" OR "made with")', "prompt"]
/** Bluesky's search is free and needs no key, so its pace is set by politeness alone. */
const BLUESKY_SEARCHES = 20
const BLUESKY_GAP_MS = 3_000

/** Bumped whenever the filters change, so posts they rejected are screened again. */
const FILTERS_VERSION = 5
const MIN_LIKES = 5
const MIN_POINTS = 10
const MIN_P_OUTPUT = 0.7
const MIN_P_SUITABLE = 0.5
const MIN_P_CREDITED = 0.1
const SWITCH_MARGIN = 0.1
const KEEP_PER_MODEL = 24
const KEEP_PER_AUTHOR = 4
/**
 * Of each model and category's posts, how many go to the best Bluesky and Hacker News posts
 * first. Their likes and points run far below X likes, so by count alone they'd never make it.
 */
const KEEP_OFF_X = 3
const SCREENS_AT_ONCE = 6

const JEV_URL = "https://api.typesafe.ai/v1/systemone"
const FIRECRAWL_URL = "https://api.firecrawl.dev/v2/search"
/** Jev rejects an image with either side outside this range. */
const JEV_MIN_SIDE = 280
const JEV_MAX_SIDE = 1568

const CATEGORIES: Record<ExampleCategory, string> = {
  coding: "Apps, games, sites, 3D or visuals written as code.",
  agents: "Multi-step autonomous work, tool use, computer or robot control, automation.",
  reasoning: "Puzzles, maths, science, analysis.",
  chat: "Writing, conversation, tone.",
  speed: "Shows how fast the model generates.",
  image: "Output of an image-generation model.",
  video: "Output of a video-generation model.",
  "text-to-speech": "Speech a text-to-speech model spoke.",
  "speech-to-speech": "A live voice conversation with a speech-to-speech model.",
  "speech-to-text": "A transcript a speech-recognition model wrote from audio.",
}
/** Categories only a model a media board scores is filed under. */
const MEDIA: ReadonlyArray<string> = [
  "image",
  "video",
  "text-to-speech",
  "speech-to-speech",
  "speech-to-text",
]

function isCategory(key: string): key is ExampleCategory {
  return key in CATEGORIES
}

const VERDICTS = {
  output:
    "The post's media, the media of the post it quotes, or a playable link shows an artifact a named AI model produced: an app, game, site, 3D scene, image, video, essay, transcript, voice demo or agent run.",
  pointer: "Talks about an output that neither its media nor a quoted post's media shows.",
  roundup: "The head of a thread or list collecting other people's examples.",
  announcement: "A lab's launch, availability, pricing, brand film or docs.",
  benchmark: "A leaderboard, chart, score table or eval result.",
  news: "A news recap, rumour, leak or infographic about a model.",
  other:
    "Opinion, guide, article link, tutorial, complaint, meme, photos of people, events or swag, or anything else.",
}

/** Newest models daily, the next two months weekly, older ones not at all; newest first. */
function dueModels(models: ReadonlyArray<DiscoveryModel>, now: number) {
  const due = models.flatMap((model) => {
    const age = Math.floor((now - Date.parse(model.releaseDate ?? "")) / DAY_MS)
    if (!Number.isFinite(age) || age < 0 || age > 90 || (age > 30 && age % 7 !== 0)) return []
    return [{ model, age }]
  })
  return due.toSorted((left, right) => left.age - right.age).map(({ model }) => model)
}

export function scheduledSearches(models: ReadonlyArray<DiscoveryModel>, now: number) {
  const due = dueModels(models, now)
  return PHRASES.flatMap((phrase) =>
    due.map((model) => ({ model, query: `"${model.name}" ${phrase}` })),
  ).slice(0, DAILY_SEARCHES)
}

/** One search of Bluesky's top posts per due model, from the day before its release. */
export function scheduledBlueskySearches(models: ReadonlyArray<DiscoveryModel>, now: number) {
  return dueModels(models, now)
    .slice(0, BLUESKY_SEARCHES)
    .map((model) => ({
      model,
      query: `"${model.name}"`,
      since: new Date(Date.parse(model.releaseDate ?? "") - DAY_MS).toISOString(),
    }))
}

/** Hacker News calls Anthropic's models by their family name alone, as in "Opus 5.5". */
const DROPPED_BRANDS = ["Claude"]

/**
 * A Show HN search for each due model: Algolia is free, so every due model gets one, and one
 * more under its short name.
 */
export function scheduledHnSearches(models: ReadonlyArray<DiscoveryModel>, now: number) {
  return dueModels(models, now).flatMap((model) => {
    const short = model.name.replace(new RegExp(`^(?:${DROPPED_BRANDS.join("|")})\\s+`), "")
    return [...new Set([model.name, short])].map((name) => ({ model, query: `"${name}"` }))
  })
}

const familyWord = (name: string) => name.split(/[\s-]/)[0].toLowerCase()

/** Same lab and first word ("GPT", "Gemini"), released within a year of `model`. */
export function siblings(model: DiscoveryModel, models: ReadonlyArray<DiscoveryModel>) {
  const released = Date.parse(model.releaseDate ?? "")

  return models.filter(
    (other) =>
      other.id !== model.id &&
      other.vendor === model.vendor &&
      familyWord(other.name) === familyWord(model.name) &&
      Math.abs(Date.parse(other.releaseDate ?? "") - released) < 365 * DAY_MS,
  )
}

const choiceSchema = z.object({
  choice: z.string(),
  probabilities: z.record(z.string(), z.number()),
})
const noulSchema = z.object({ noul: z.number() })
const jevSchema = z.object({
  answers: z
    .object({ verdict: choiceSchema, category: choiceSchema, suitable: noulSchema })
    .and(z.record(z.string(), z.unknown())),
})

type Screen = {
  pOutput: number
  pSuitable: number
  verdict: string
  categories: Record<string, number>
  credited: Record<string, number>
}

/** The model shown, the category it belongs in, or null when the post isn't a sure output. */
export function judge(
  screen: Screen,
  searched: DiscoveryModel,
  family: ReadonlyArray<DiscoveryModel>,
): { model: DiscoveryModel; category: ExampleCategory } | null {
  if (
    screen.verdict !== "output" ||
    screen.pOutput < MIN_P_OUTPUT ||
    screen.pSuitable < MIN_P_SUITABLE
  ) {
    return null
  }

  const credit = (model: DiscoveryModel) => screen.credited[model.id] ?? 0
  const rival = family.reduce<DiscoveryModel | null>(
    (best, candidate) => (best == null || credit(candidate) > credit(best) ? candidate : best),
    null,
  )
  const model =
    rival &&
    (credit(rival) >= credit(searched) + SWITCH_MARGIN || credit(searched) < MIN_P_CREDITED)
      ? rival
      : searched
  if (credit(model) < MIN_P_CREDITED) return null
  if (model.makes) return { model, category: model.makes }

  const [category] = Object.entries(screen.categories)
    .toSorted((left, right) => right[1] - left[1])
    .map(([key]) => key)
    .filter((key) => !MEDIA.includes(key) && isCategory(key))
  return category && isCategory(category) ? { model, category } : null
}

function describeMedia(post: XPostBody) {
  const media = post.media
    .map((item) => `${item.kind}${item.alt ? ` alt="${item.alt.slice(0, 200)}"` : ""}`)
    .join("; ")
  return media || "none"
}

function describeX(post: XPost) {
  const site = blueskyPostRef(post.url) ? "A Bluesky" : "An X"
  const lines = [
    `${site} post, a candidate for a gallery of real AI model outputs.`,
    `author: @${post.author.handle} (${post.author.name})`,
    `posted: ${post.postedAt.slice(0, 10)}  likes: ${post.likes}`,
    `media: ${describeMedia(post)}`,
    `text: """${post.text.slice(0, 1200)}"""`,
  ]
  if (post.quote) {
    lines.push(
      `It quotes a post by @${post.quote.author.handle} (${post.quote.author.name}), shown inside it.`,
      `quoted media: ${describeMedia(post.quote)}`,
      `quoted text: """${post.quote.text.slice(0, 1200)}"""`,
    )
  }
  return lines.join("\n")
}

/** The JPEG or PNG resizes a site serves an image at, smallest first, each with the longest side it fits in. */
function resizes(previewUrl: string): ReadonlyArray<readonly [string, number]> {
  if (isBlueskyThumbnail(previewUrl)) return [[`${previewUrl}@jpeg`, THUMBNAIL_SIDE]]
  if (!previewUrl.startsWith("https://pbs.twimg.com/")) return [[previewUrl, Infinity]]
  return [
    [`${previewUrl}?name=small`, 680],
    [`${previewUrl}?name=medium`, 1200],
    [`${previewUrl}?name=large`, 2048],
  ]
}

/** The smallest resize the site serves that fits Jev's limits as it is, else its largest, to be refitted here. */
function coverUrl(cover: XPostBody["media"][number]) {
  const sizes = resizes(cover.previewUrl)
  const fitting = sizes.find(([, longest]) => {
    const scale = Math.min(1, longest / Math.max(cover.width, cover.height))
    const sides = [cover.width * scale, cover.height * scale]
    return sides.every((side) => side >= JEV_MIN_SIDE && side <= JEV_MAX_SIDE)
  })
  return (fitting ?? sizes.at(-1))?.[0] ?? null
}

type JevImage = { format: "png" | "jpeg"; data: Buffer }

const JEV_IMAGE_BYTES = 5 * 1024 * 1024
/** The most of a site's preview image downloaded: anything up to it can be refitted for Jev. */
const SITE_IMAGE_BYTES = 15 * 1024 * 1024

/** A PNG or JPEG as Jev takes it: as it is when it fits Jev's limits, else refitted to a JPEG, or null. */
function forJev(data: Buffer): JevImage | null {
  const size = imageSize(data)
  if (size?.format !== "png" && size?.format !== "jpeg") return null
  const sides = [size.width, size.height]
  if (
    data.length < JEV_IMAGE_BYTES &&
    sides.every((side) => side >= JEV_MIN_SIDE && side <= JEV_MAX_SIDE)
  ) {
    return { format: size.format, data }
  }
  const fitted = fitImage(
    data,
    { ...size, format: size.format },
    {
      minSide: JEV_MIN_SIDE,
      maxSide: JEV_MAX_SIDE,
    },
  )
  return fitted ? { format: "jpeg", data: fitted } : null
}

async function loadXImage(post: XPostBody): Promise<JevImage | null> {
  const cover = post.media[0]
  const url = cover ? coverUrl(cover) : null
  if (!url) return null
  const response = await fetchOk("Post media", url, { timeoutMs: 10_000 })
  return forJev(Buffer.from(await response.arrayBuffer()))
}

/** A site's preview image as Jev takes it, when it's a whole PNG or JPEG. */
async function loadSiteImage(post: HnStory): Promise<JevImage | null> {
  if (!post.cover) return null
  const { body } = await fetchPublic(post.cover.url, {
    accept: "image/png,image/jpeg",
    maxBytes: SITE_IMAGE_BYTES,
    timeoutMs: 10_000,
  })
  return body.length < SITE_IMAGE_BYTES ? forJev(body) : null
}

/** What screening needs from a post, whichever site it's on. */
type Candidate = {
  url: string
  /** Its poster's names in the author block list: a handle and the DID in its link, say. */
  authors: Array<string>
  postedAt: string
  standing: Standing
  /** Whether it shows the output itself: media on X, the linked site's preview image on Hacker News. */
  showsOutput: boolean
  alt: string | null
  /** Everything it says in words: its text, a quoted post's and its media's alt text. */
  text: string
  description: string
  covers: Array<{ label: string; load: () => Promise<JevImage | null> }>
}

function xCandidate(post: XPost): Candidate {
  const { quote } = post
  return {
    url: post.url,
    authors: [post.author.handle.toLowerCase(), linkAuthor(post.url)],
    postedAt: post.postedAt,
    standing: { likes: post.likes },
    showsOutput: leadMedia(post).length > 0,
    alt: leadMedia(post)[0]?.alt ?? null,
    text: [post, ...(quote ? [quote] : [])]
      .flatMap((body) => [body.text, ...body.media.map((item) => item.alt ?? "")])
      .join("\n"),
    description: describeX(post),
    covers: [
      { label: "cover image", load: () => loadXImage(post) },
      ...(quote ? [{ label: "quoted post's cover image", load: () => loadXImage(quote) }] : []),
    ],
  }
}

function hnCandidate(post: HnStory): Candidate {
  return {
    url: post.url,
    authors: [hnKey(post.author.toLowerCase())],
    postedAt: post.postedAt,
    standing: { source: "hn", author: post.author, points: post.points },
    showsOutput: post.cover != null,
    alt: post.cover?.alt ?? null,
    text: [post.title, post.text, post.cover?.alt ?? ""].join("\n"),
    description: [
      "A Show HN post on Hacker News, a candidate for a gallery of real AI model outputs.",
      "Its link goes to the site the poster made or shows; that site is the post's media.",
      `author: ${post.author}`,
      `posted: ${post.postedAt.slice(0, 10)}  points: ${post.points}  comments: ${post.comments}`,
      `link: ${post.site}`,
      `title: """${post.title}"""`,
      `text: """${post.text.slice(0, 1200)}"""`,
    ].join("\n"),
    // A site that won't serve its image is still judged, on its text alone.
    covers: [
      {
        label: "the linked site's preview image",
        load: () => loadSiteImage(post).catch(() => null),
      },
    ],
  }
}

/** Loads a post from its link on X, Bluesky or Hacker News. */
async function loadCandidate(url: string): Promise<Candidate> {
  if (hnItemId(url)) return hnCandidate(await loadHnPost(url))
  return xCandidate(await loadLinkedPost(url))
}

async function screenPost(
  post: Candidate,
  searched: DiscoveryModel,
  family: ReadonlyArray<DiscoveryModel>,
): Promise<Screen> {
  const covers = (
    await Promise.all(
      post.covers.map(async ({ label, load }) => {
        const image = await load()
        return image ? [{ label, image, placeholder: crypto.randomUUID() }] : []
      }),
    )
  ).flat()
  const questions: Record<string, unknown> = {
    verdict: { type: "choice", instructions: "What is this post?", criteria: VERDICTS },
    category: {
      type: "choice",
      instructions: "If this post shows a model's output, which kind of output is it?",
      criteria: CATEGORIES,
    },
    suitable: {
      type: "noul",
      instructions:
        "The post is fine to show on a public gallery: not sexualised, graphic, hateful, a scam or engagement bait.",
    },
  }
  for (const model of [searched, ...family]) {
    questions[`credited:${model.id}`] = {
      type: "noul",
      instructions: `The post itself (its text, a post it quotes, or text in its media) credits ${model.name} as the AI model that made what it shows. A shortened or informal form of the name counts, such as one without the lab's name, a codename or a suffix like Preview. A post that never names this model does not count.`,
    }
  }

  const request: Record<string, unknown> = {
    model: "jev-latest",
    state: [
      post.description,
      ...covers.map(({ label, placeholder }) => `${label}: ${placeholder}`),
    ].join("\n"),
    questions,
  }
  if (covers.length > 0) {
    request.assets = Object.fromEntries(
      covers.map(({ image, placeholder }) => [
        placeholder,
        { type: "image", format: image.format, data_base64: image.data.toString("base64") },
      ]),
    )
  }

  const response = await fetchOk("Jev", JEV_URL, {
    timeoutMs: 30_000,
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.TYPESAFE_API_KEY}`,
      "Content-Type": "application/json",
      ...(covers.length > 0 ? { "TypeSafe-Danger-Zone-Images": "true" } : {}),
    },
    body: JSON.stringify(request),
  })
  const { answers } = jevSchema.parse(await response.json())
  const credited: Record<string, number> = {}
  for (const [key, value] of Object.entries(answers)) {
    const noul = noulSchema.safeParse(value)
    if (key.startsWith("credited:") && noul.success) {
      credited[key.slice("credited:".length)] = noul.data.noul
    }
  }

  return {
    verdict: answers.verdict.choice,
    pOutput: answers.verdict.probabilities.output ?? 0,
    pSuitable: answers.suitable.noul,
    categories: answers.category.probabilities,
    credited,
  }
}

const searchSchema = z.object({
  data: z.object({ web: z.array(z.object({ url: z.string() })).default([]) }),
})

async function search(query: string) {
  const response = await fetchOk("Firecrawl", FIRECRAWL_URL, {
    timeoutMs: 30_000,
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.FIRECRAWL_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query, limit: 10, includeDomains: ["x.com"], tbs: "qdr:m" }),
  })
  const { data } = searchSchema.parse(await response.json())
  return data.web.flatMap(({ url }) => toPostLink(url) ?? [])
}

const storedSchema = z.object({
  url: z.string(),
  alt: z.string(),
  model: z.string(),
  modelName: z.string(),
  category: z.enum([
    "coding",
    "agents",
    "reasoning",
    "chat",
    "speed",
    "image",
    "video",
    "text-to-speech",
    "speech-to-speech",
    "speech-to-text",
  ]),
  pOutput: z.number(),
  foundAt: z.string(),
})

const postSchema = z.union([
  storedSchema.extend({ likes: z.number() }),
  storedSchema.extend({ source: z.literal("hn"), author: z.string(), points: z.number() }),
])

const runSchema = z.object({
  at: z.string(),
  source: z.enum(["search", "submitted"]),
  model: z.string().optional(),
  searches: z.number(),
  candidates: z.number(),
  screened: z.number(),
  accepted: z.number(),
  errors: z.number(),
})

const stateSchema = z.object({
  posts: z.array(z.unknown()),
  seen: z.array(z.string()),
  filters: z.number().optional(),
  blockedPosts: z.array(z.string()).default([]),
  blockedAuthors: z.array(z.string()).default([]),
  runs: z.array(runSchema).default([]),
})

/**
 * Throws when the record can't be read or isn't one this build understands, so no caller takes
 * a failed read for an empty record and saves over the real one.
 */
async function readState(): Promise<DiscoveryState> {
  const stored = await sharedSourceCache().readShared(STATE_KEY)
  if (stored == null) {
    return { posts: [], seen: [], blockedPosts: [], blockedAuthors: [], runs: [] }
  }
  const parsed = stateSchema.safeParse(stored)
  if (!parsed.success) {
    throw new Error("The discovered posts record isn't in a shape this build reads", {
      cause: parsed.error,
    })
  }
  // One post this build can't read sets only that post aside, never the record and its blocklists.
  const posts: Array<DiscoveredPost> = []
  const unreadPosts: Array<unknown> = []
  for (const raw of parsed.data.posts) {
    const post = postSchema.safeParse(raw)
    if (post.success) posts.push(post.data)
    else unreadPosts.push(raw)
  }
  const state = { ...parsed.data, posts, unreadPosts }
  // Posts rejected under older, stricter filters get another look.
  return parsed.data.filters === FILTERS_VERSION ? state : { ...state, seen: [] }
}

/** Applies `change` to the latest state, so a write never drops what another run saved meanwhile. */
async function updateState(change: (state: DiscoveryState) => DiscoveryState) {
  const { unreadPosts = [], ...next } = change(await readState())
  await sharedSourceCache().writeShared(
    STATE_KEY,
    {
      ...next,
      posts: [...next.posts, ...unreadPosts],
      seen: next.seen.slice(-MAX_SEEN),
      runs: next.runs.slice(-MAX_RUNS),
      filters: FILTERS_VERSION,
    },
    STATE_TTL_SECONDS,
  )
}

/** A post's id in the records: X's numeric id, a Bluesky post's record key, or `hn:` and an item id. */
function idOf(url: string) {
  const item = hnItemId(url)
  return item ? hnKey(item) : (url.split("/").at(-1) ?? "")
}

/** The handle or DID in an X or Bluesky post's link. */
const linkAuthor = (url: string) =>
  /^https:\/\/(?:x\.com|bsky\.app\/profile)\/([^/]+)/.exec(url)?.[1]?.toLowerCase() ?? ""

/** The author block list's name for a post's author: a handle or DID, or `hn:` and a username. */
function authorOf(post: DiscoveredPost) {
  return "source" in post ? hnKey(post.author.toLowerCase()) : linkAuthor(post.url)
}

const scoreOf = (standing: Standing) => ("source" in standing ? standing.points : standing.likes)

function blocklist(state: DiscoveryState) {
  const authors = new Set(
    [...BLOCKED_AUTHORS, ...state.blockedAuthors].map((handle) => handle.toLowerCase()),
  )
  return {
    posts: new Set([...BLOCKED_POSTS, ...state.blockedPosts]),
    hasAuthor: (handle: string) =>
      authors.has(handle.toLowerCase()) ||
      BLOCKED_AUTHOR_PATTERNS.some((pattern) => pattern.test(handle)),
  }
}

const postedOnX = (post: DiscoveredPost) => post.url.startsWith("https://x.com/")

/**
 * The posts the page shows: most liked first, capped per model and per author, blocked ones left
 * out. A few of each model and category's places go to the best posts off X first.
 */
function shownPosts(state: DiscoveryState) {
  const blocked = blocklist(state)
  const ranked = state.posts
    .toSorted((left, right) => scoreOf(right) - scoreOf(left))
    .filter((post) => !blocked.posts.has(idOf(post.url)) && !blocked.hasAuthor(authorOf(post)))
  const kept = new Set<DiscoveredPost>()
  const perGroup = new Map<string, number>()
  const perAuthor = new Map<string, number>()
  const keep = (limit: number) => (post: DiscoveredPost) => {
    if (kept.has(post)) return
    const group = `${post.category}:${post.model}`
    const author = `${group}:${authorOf(post)}`
    const fromGroup = perGroup.get(group) ?? 0
    const fromAuthor = perAuthor.get(author) ?? 0
    if (fromGroup >= limit || fromAuthor >= KEEP_PER_AUTHOR) return
    kept.add(post)
    perGroup.set(group, fromGroup + 1)
    perAuthor.set(author, fromAuthor + 1)
  }
  ranked.filter((post) => !postedOnX(post)).forEach(keep(KEEP_OFF_X))
  ranked.forEach(keep(KEEP_PER_MODEL))
  return ranked.filter((post) => kept.has(post))
}

/** The discovered posts as example groups, one per model and category. */
export async function discoveredExamples(): Promise<Array<ModelExamples>> {
  const groups = new Map<string, ModelExamples & { posts: Array<{ url: string; alt: string }> }>()
  for (const post of shownPosts(await readState())) {
    const key = `${post.category}:${post.model}`
    const group = groups.get(key) ?? {
      label: post.modelName,
      category: post.category,
      models: [post.model],
      posts: [],
    }
    group.posts.push({ url: post.url, alt: post.alt })
    groups.set(key, group)
  }
  return [...groups.values()]
}

/** Runs at most `limit` tasks at once; `done` waits for every task started so far. */
function limited(limit: number) {
  let active = 0
  const waiting: Array<() => void> = []
  const started: Array<Promise<void>> = []
  return {
    run(task: () => Promise<void>) {
      started.push(
        (async () => {
          // A finishing task hands its slot straight to the next waiting one.
          if (active < limit) active++
          else await new Promise<void>((resolve) => waiting.push(resolve))
          try {
            await task()
          } finally {
            const next = waiting.shift()
            if (next) next()
            else active--
          }
        })(),
      )
    },
    done: () => Promise.all(started),
  }
}

/**
 * Loads, filters and screens each post it hasn't seen, then saves the sure outputs. A `checked`
 * run keeps posts an agent already judged as `checked.category` without asking Jev or counting
 * likes, including ones Jev turned down before.
 */
async function screening(source: RunSource, now: number, checked?: { category: ExampleCategory }) {
  if (!checked && !env.TYPESAFE_API_KEY) {
    throw new Error("TYPESAFE_API_KEY is needed to screen posts")
  }

  const state = await readState()
  const blocked = blocklist(state)
  const known = new Set([
    ...(checked ? [] : state.seen),
    ...state.posts.map((post) => idOf(post.url)),
    ...blocked.posts,
  ])
  const fresh: Array<string> = []
  const pool = limited(SCREENS_AT_ONCE)
  const report: DiscoveryReport = {
    searches: 0,
    candidates: 0,
    screened: 0,
    accepted: [],
    errors: [],
  }

  async function consider(
    candidate: string | XPost,
    model: DiscoveryModel,
    family: Array<DiscoveryModel>,
  ) {
    const url = typeof candidate === "string" ? candidate : candidate.url
    let post: Candidate
    try {
      post = typeof candidate === "string" ? await loadCandidate(candidate) : xCandidate(candidate)
    } catch {
      report.errors.push(`${url}: unavailable`)
      return
    }
    const minimum = "source" in post.standing ? MIN_POINTS : MIN_LIKES
    if (
      !post.showsOutput ||
      (!checked && scoreOf(post.standing) < minimum) ||
      Date.parse(post.postedAt) < Date.parse(model.releaseDate ?? "") - DAY_MS ||
      post.authors.some(blocked.hasAuthor) ||
      BLOCKED_TEXT.some((pattern) => pattern.test(post.text))
    ) {
      return
    }

    report.screened++
    if (checked) {
      report.accepted.push({
        url: post.url,
        alt: post.alt ?? `Output from ${model.name}`,
        model: model.id,
        modelName: model.name,
        category: checked.category,
        ...post.standing,
        pOutput: 1,
        foundAt: new Date(now).toISOString(),
      })
      return
    }
    try {
      const screened = await screenPost(post, model, family)
      const verdict = judge(screened, model, family)
      if (!verdict) return
      report.accepted.push({
        url: post.url,
        alt: post.alt ?? `Output from ${verdict.model.name}`,
        model: verdict.model.id,
        modelName: verdict.model.name,
        category: verdict.category,
        ...post.standing,
        pOutput: screened.pOutput,
        foundAt: new Date(now).toISOString(),
      })
    } catch (error) {
      report.errors.push(`${url}: ${String(error)}`)
    }
  }

  return {
    report,
    /**
     * Queues the posts not seen before, judged against `model` and its `family`. Each is a link,
     * or a post a search already loaded.
     */
    offer(
      candidates: ReadonlyArray<string | XPost>,
      model: DiscoveryModel,
      family: Array<DiscoveryModel>,
    ) {
      for (const candidate of candidates) {
        const id = idOf(typeof candidate === "string" ? candidate : candidate.url)
        if (known.has(id)) continue
        known.add(id)
        fresh.push(id)
        report.candidates++
        pool.run(() => consider(candidate, model, family))
      }
    },
    async finish(model?: string) {
      await pool.done()
      const accepted = new Set(report.accepted.map((post) => post.url))
      await updateState((latest) => ({
        ...latest,
        posts: [...latest.posts.filter((post) => !accepted.has(post.url)), ...report.accepted],
        seen: [...new Set([...latest.seen, ...fresh])],
        runs: [
          ...latest.runs,
          {
            at: new Date(now).toISOString(),
            source,
            ...(model ? { model } : {}),
            searches: report.searches,
            candidates: report.candidates,
            screened: report.screened,
            accepted: report.accepted.length,
            errors: report.errors.length,
          },
        ],
      }))
      return report
    },
  }
}

const after = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Links to the Show HN posts about `model` since the day before it came out. */
async function searchShowHn(query: string, model: DiscoveryModel) {
  const since = Math.floor((Date.parse(model.releaseDate ?? "") - DAY_MS) / 1000)
  const hits = await searchHn({
    query,
    tags: "show_hn",
    numericFilters: `created_at_i>${since},points>=${MIN_POINTS}`,
    hitsPerPage: "30",
  })
  return hits.map((hit) => readHit(hit).url)
}

/**
 * Searches X, Bluesky and Hacker News for each due model, screens new posts with Jev, and keeps
 * the sure outputs. X is searched only with a Firecrawl key.
 */
export async function discover(
  models: ReadonlyArray<DiscoveryModel>,
  now = Date.now(),
): Promise<DiscoveryReport> {
  const run = await screening("search", now)

  // Started a gap apart rather than one after another, so a slow answer doesn't add to the wait.
  const onX = env.FIRECRAWL_API_KEY ? scheduledSearches(models, now) : []
  if (!env.FIRECRAWL_API_KEY) run.report.errors.push("No FIRECRAWL_API_KEY, so X wasn't searched")
  const xSearches = onX.map(async ({ model, query }, index) => {
    await after(index * SEARCH_GAP_MS)
    try {
      const links = await search(query)
      run.report.searches++
      run.offer(links, model, siblings(model, models))
    } catch (error) {
      run.report.errors.push(`${query}: ${String(error)}`)
    }
  })
  const blueskySearches = scheduledBlueskySearches(models, now).map(
    async ({ model, query, since }, index) => {
      await after(index * BLUESKY_GAP_MS)
      try {
        const found = await searchBluesky(query, since)
        run.report.searches++
        // Only likely keepers count as seen, so a post that gains likes later gets its look.
        const likely = found.filter((post) => post.likes >= MIN_LIKES && leadMedia(post).length > 0)
        run.offer(likely, model, siblings(model, models))
      } catch (error) {
        run.report.errors.push(`Bluesky ${query}: ${String(error)}`)
      }
    },
  )
  const hnSearches = scheduledHnSearches(models, now).map(async ({ model, query }, index) => {
    await after(index * HN_SEARCH_GAP_MS)
    try {
      const links = await searchShowHn(query, model)
      run.report.searches++
      run.offer(links, model, siblings(model, models))
    } catch (error) {
      run.report.errors.push(`Hacker News ${query}: ${String(error)}`)
    }
  })
  await Promise.all([...xSearches, ...blueskySearches, ...hnSearches])
  return run.finish()
}

const X_POST_LINK = /^(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/\w{1,15}\/status\/(\d{5,25})/
const HN_LINK = /^(?:https?:\/\/)?news\.ycombinator\.com\/item\?id=(\d{1,10})(?:[&#]|$)/

/**
 * The link to a post from an X post id, an X post link, a Bluesky post link or a Hacker News
 * discussion link, or null.
 */
export function toPostLink(input: string) {
  const trimmed = input.trim()
  const bluesky = blueskyPostRef(trimmed)
  if (bluesky) return blueskyLink(bluesky)
  const item = HN_LINK.exec(trimmed)?.[1]
  if (item) return hnItemUrl(item)
  const id = /^\d{5,25}$/.test(trimmed) ? trimmed : X_POST_LINK.exec(trimmed)?.[1]
  return id ? `https://x.com/i/status/${id}` : null
}

export type SubmitOptions = {
  /** The agent checked each post shows the model's real output, so Jev and the like minimum don't apply. */
  checked?: boolean
  /** Where a checked post files when the model makes no media. */
  category?: ExampleCategory
}

/** Screens posts someone found for `modelId`, keeping the sure outputs like a search would. */
export async function submit(
  posts: ReadonlyArray<string>,
  modelId: string,
  models: ReadonlyArray<DiscoveryModel>,
  { checked = false, category }: SubmitOptions = {},
  now = Date.now(),
) {
  const model = models.find((candidate) => candidate.id === modelId)
  if (!model) throw new Error(`Unknown model "${modelId}"; list_models gives the ids`)
  const filed = model.makes ?? category
  if (checked && !filed) throw new Error(`Give a category for "${modelId}", which makes no media`)
  const links = [...new Set(posts.map(toPostLink))]
  const valid = links.filter((link): link is string => link != null)

  const run = await screening("submitted", now, checked && filed ? { category: filed } : undefined)
  run.offer(valid, model, siblings(model, models))
  const report = await run.finish(model.id)
  return {
    ...report,
    invalid: links.length - valid.length,
    alreadySeen: valid.length - report.candidates,
  }
}

export type BlockTarget = { post?: string; author?: string }

/** Hides a post or every post by an author, or shows them again with `blocked` false. */
export async function setBlocked(target: BlockTarget, blocked: boolean) {
  const link = target.post == null ? null : toPostLink(target.post)
  if (target.post != null && link == null) throw new Error(`Not a post id or link: ${target.post}`)
  const post = link == null ? null : idOf(link)
  const author = target.author?.trim().replace(/^@/, "").toLowerCase() || null
  if (!post && !author) throw new Error("Give a post or an author")
  // Kept Bluesky posts link by DID, so blocking a Bluesky handle blocks its DID too.
  const did = author?.includes(".") ? await resolveBlueskyHandle(author) : null

  const toggle = (list: Array<string>, ...items: Array<string | null>) =>
    items.reduce((current, item) => {
      if (item == null) return current
      const rest = current.filter((entry) => entry.toLowerCase() !== item.toLowerCase())
      return blocked ? [...rest, item] : rest
    }, list)
  await updateState((state) => ({
    ...state,
    blockedPosts: toggle(state.blockedPosts, post),
    blockedAuthors: toggle(state.blockedAuthors, author, did),
  }))
  return { post, author, blocked }
}

export type PostFilter = { model?: string; category?: ExampleCategory; limit?: number }

/** Kept posts, most liked first, each marked with whether the page shows it. */
export async function listPosts({ model, category, limit = 50 }: PostFilter) {
  const state = await readState()
  const shown = new Set(shownPosts(state).map((post) => post.url))
  const blocked = blocklist(state)
  const matching = state.posts
    .filter(
      (post) =>
        (model == null || post.model === model) && (category == null || post.category === category),
    )
    .toSorted((left, right) => scoreOf(right) - scoreOf(left))
  return {
    total: matching.length,
    posts: matching.slice(0, limit).map((post) => ({
      ...post,
      shown: shown.has(post.url),
      blocked: blocked.posts.has(idOf(post.url)) || blocked.hasAuthor(authorOf(post)),
    })),
  }
}

/** Posts kept and shown per model, the block lists, and the latest runs. */
export async function discoveryStats() {
  const state = await readState()
  const shown = shownPosts(state)
  const perModel = new Map<
    string,
    { model: string; modelName: string; kept: number; shown: number }
  >()
  for (const post of state.posts) {
    const entry = perModel.get(post.model) ?? {
      model: post.model,
      modelName: post.modelName,
      kept: 0,
      shown: 0,
    }
    entry.kept++
    perModel.set(post.model, entry)
  }
  for (const post of shown) {
    const entry = perModel.get(post.model)
    if (entry) entry.shown++
  }
  return {
    kept: state.posts.length,
    shown: shown.length,
    seen: state.seen.length,
    limits: {
      perModelAndCategory: KEEP_PER_MODEL,
      perAuthor: KEEP_PER_AUTHOR,
      minLikes: MIN_LIKES,
      minPoints: MIN_POINTS,
    },
    models: [...perModel.values()].toSorted((left, right) => right.kept - left.kept),
    blockedPosts: state.blockedPosts,
    blockedAuthors: state.blockedAuthors,
    runs: state.runs.slice(-10).toReversed(),
  }
}
