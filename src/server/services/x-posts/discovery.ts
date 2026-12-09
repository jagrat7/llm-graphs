import { count, desc, eq, inArray, ne, notInArray, sql } from "drizzle-orm"
import { z } from "zod"

import { env } from "#/env"

import { database } from "../db/client"
import { bumpRevision } from "../db/revisions"
import { blocks, discoveryRuns, posts as postsTable, seenPosts } from "../db/schema"
import { fetchOk } from "../providers/utils"
import {
  blueskyLink,
  resolveBlueskyHandle,
  blueskyPostRef,
  isBlueskyThumbnail,
  searchBluesky,
  THUMBNAIL_SIDE,
  withDurations,
} from "./bluesky"
import { BLOCKED_TEXT, type ExampleCategory } from "./examples"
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
import { blocklist, KEEP_PER_AUTHOR, KEEP_PER_MODEL, shownPosts, type KeptPost } from "./shown"
import {
  EXAMPLES_RECORD,
  keptPosts,
  readBlockRows,
  requireCopied,
  selectBlocks,
  type PostContent,
} from "./store"
import { refreshView } from "./view"
import { leadMedia, loadLinkedPost, withLeadAlt, type XPost, type XPostBody } from "./x-posts"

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

/** What a post's site counts it by: likes on X and Bluesky, points on Hacker News. */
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

export type DiscoveryReport = {
  searches: number
  candidates: number
  screened: number
  accepted: Array<DiscoveredPost>
  errors: Array<string>
}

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
  /** The post as loaded, kept as the page's copy once it's accepted. */
  content: XPost | HnStory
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
    content: post,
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
    content: post,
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

/** A post's id in the records: X's numeric id, a Bluesky post's record key, or `hn:` and an item id. */
export function idOf(url: string) {
  const item = hnItemId(url)
  return item ? hnKey(item) : (url.split("/").at(-1) ?? "")
}

/** The handle or DID in an X or Bluesky post's link. */
export const linkAuthor = (url: string) =>
  /^https:\/\/(?:x\.com|bsky\.app\/profile)\/([^/]+)/.exec(url)?.[1]?.toLowerCase() ?? ""

const scoreOf = (standing: Standing) => ("source" in standing ? standing.points : standing.likes)

/** The page's copy of an accepted post, its cover described by `alt` when its site gives none. */
async function storedContent(content: XPost | HnStory, alt: string): Promise<PostContent | null> {
  if (content.source === "hn") {
    const { cover } = content
    return cover ? { ...content, cover: { ...cover, alt: cover.alt ?? alt } } : null
  }
  // A Bluesky search leaves out video lengths, which only its playlists give.
  const [body, quote] =
    content.source === "bluesky"
      ? await Promise.all([
          withDurations(content),
          content.quote ? withDurations(content.quote) : null,
        ])
      : [content, content.quote ?? null]
  return withLeadAlt({ ...content, ...body, quote }, alt)
}

type Accepted = { post: DiscoveredPost; content: XPost | HnStory }

async function postRow({ post, content }: Accepted, now: string) {
  const stored = await storedContent(content, post.alt).catch(() => null)
  const authorHandle = content.source === "bluesky" ? content.author.handle.toLowerCase() : null
  return {
    id: idOf(post.url),
    source: content.source,
    url: post.url,
    authorKey: content.source === "hn" ? hnKey(content.author.toLowerCase()) : linkAuthor(post.url),
    authorHandle,
    model: post.model,
    modelName: post.modelName,
    category: post.category,
    alt: post.alt,
    pOutput: post.pOutput,
    score: scoreOf(post),
    postedAt: content.postedAt,
    foundAt: post.foundAt,
    content: stored,
    loadedAt: stored ? now : null,
    checkedAt: now,
  }
}

/** A kept post as discovery reported it when it was found. */
function discovered(post: KeptPost): DiscoveredPost {
  const { url, alt, model, modelName, category, pOutput, foundAt } = post
  const standing: Standing =
    post.source === "hn"
      ? { source: "hn", author: post.authorKey.replace(/^hn:/, ""), points: post.score }
      : { likes: post.score }
  return { url, alt, model, modelName, category, pOutput, foundAt, ...standing }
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

  const connection = await requireCopied()
  const { db } = connection
  const [keptIds, seenIds, blockRows] = await Promise.all([
    db.select({ id: postsTable.id }).from(postsTable),
    // Posts turned down under older filters get another look.
    checked
      ? []
      : db
          .select({ id: seenPosts.id })
          .from(seenPosts)
          .where(eq(seenPosts.filters, FILTERS_VERSION)),
    selectBlocks(db),
  ])
  const blocked = blocklist(readBlockRows(blockRows))
  const known = new Set([
    ...seenIds.map(({ id }) => id),
    ...keptIds.map(({ id }) => id),
    ...blocked.posts,
  ])
  const fresh: Array<string> = []
  const accepted: Array<Accepted> = []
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
    const accept = (found: DiscoveredPost) => {
      report.accepted.push(found)
      accepted.push({ post: found, content: post.content })
    }
    if (checked) {
      accept({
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
      accept({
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
    /** Saves the accepted posts with their content, the posts seen, and the run, in one step. */
    async finish(model?: string) {
      await pool.done()
      const at = new Date(now).toISOString()
      const rows = await Promise.all(accepted.map((found) => postRow(found, at)))
      await connection.atomic([
        db.insert(discoveryRuns).values({
          at,
          source,
          model: model ?? null,
          searches: report.searches,
          candidates: report.candidates,
          screened: report.screened,
          accepted: report.accepted.length,
          errors: report.errors.length,
        }),
        ...(rows.length > 0 ? [db.insert(postsTable).values(rows).onConflictDoNothing()] : []),
        ...(fresh.length > 0
          ? [
              db
                .insert(seenPosts)
                .values(fresh.map((id) => ({ id, filters: FILTERS_VERSION, seenAt: at })))
                .onConflictDoUpdate({
                  target: seenPosts.id,
                  set: { filters: FILTERS_VERSION, seenAt: at },
                }),
            ]
          : []),
        db.delete(seenPosts).where(ne(seenPosts.filters, FILTERS_VERSION)),
        db
          .delete(seenPosts)
          .where(
            inArray(
              seenPosts.id,
              db
                .select({ id: seenPosts.id })
                .from(seenPosts)
                .orderBy(desc(seenPosts.seenAt))
                .offset(MAX_SEEN),
            ),
          ),
        db
          .delete(discoveryRuns)
          .where(
            notInArray(
              discoveryRuns.id,
              db
                .select({ id: discoveryRuns.id })
                .from(discoveryRuns)
                .orderBy(desc(discoveryRuns.id))
                .limit(MAX_RUNS),
            ),
          ),
        ...(rows.length > 0 ? [bumpRevision(db, EXAMPLES_RECORD)] : []),
      ])
      if (rows.length > 0) await refreshView(connection)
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

const X_POST_LINK =
  /^(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/\w{1,15}\/status\/(\d{5,25})(?!\d)/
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
  const links = posts.map(toPostLink)
  // A Bluesky post linked by handle and by DID is one post, so it's screened and counted once,
  // by its DID link: a DID names the account for good, a handle may be one it no longer uses.
  const byPost = new Map<string, string>()
  for (const link of links) {
    if (link == null) continue
    const kept = byPost.get(idOf(link))
    if (kept == null || !kept.includes("/profile/did:")) byPost.set(idOf(link), link)
  }
  const valid = [...byPost.values()]

  const run = await screening("submitted", now, checked && filed ? { category: filed } : undefined)
  run.offer(valid, model, siblings(model, models))
  const report = await run.finish(model.id)
  return {
    ...report,
    invalid: links.filter((link) => link == null).length,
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

  const keys = [
    ...(post ? [{ kind: "post", key: post }] : []),
    ...[author, did].flatMap((key) => (key ? [{ kind: "author", key: key.toLowerCase() }] : [])),
  ]
  const connection = await requireCopied()
  const { db } = connection
  await connection.atomic([
    blocked
      ? db.insert(blocks).values(keys).onConflictDoNothing()
      : db.delete(blocks).where(
          sql`(${blocks.kind}, ${blocks.key}) in (${sql.join(
            keys.map(({ kind, key }) => sql`(${kind}, ${key})`),
            sql`, `,
          )})`,
        ),
    bumpRevision(db, EXAMPLES_RECORD),
  ])
  await refreshView(connection)
  return { post, author, blocked }
}

/** What a server without a database reads, as a server without Redis read an empty store. */
const NOTHING_KEPT = { posts: [], blocks: { posts: [], authors: [] } }

export type PostFilter = { model?: string; category?: ExampleCategory; limit?: number }

/** The posts the page can show: not gone, and loaded. */
const showable = <Post extends { gone: boolean; loaded: boolean }>(kept: ReadonlyArray<Post>) =>
  kept.filter((post) => !post.gone && post.loaded)

/** Kept posts, most liked first, each marked with whether the page shows it. */
export async function listPosts({ model, category, limit = 50 }: PostFilter) {
  const connection = database()
  const kept = connection ? await keptPosts(connection.db) : NOTHING_KEPT
  const shown = new Set(shownPosts(showable(kept.posts), kept.blocks).map((post) => post.id))
  const blocked = blocklist(kept.blocks)
  const matching = kept.posts
    .filter(
      (post) =>
        (model == null || post.model === model) && (category == null || post.category === category),
    )
    .toSorted((left, right) => right.score - left.score)
  return {
    total: matching.length,
    posts: matching.slice(0, limit).map((post) => ({
      ...discovered(post),
      shown: shown.has(post.id),
      blocked: blocked.hides(post),
      gone: post.gone,
      loaded: post.loaded,
    })),
  }
}

/** Posts kept and shown per model, the block lists, and the latest runs. */
export async function discoveryStats() {
  const db = database()?.db
  const [kept, [seen], runs] = db
    ? await Promise.all([
        keptPosts(db),
        db.select({ count: count() }).from(seenPosts).where(eq(seenPosts.filters, FILTERS_VERSION)),
        db.select().from(discoveryRuns).orderBy(desc(discoveryRuns.id)).limit(10),
      ])
    : [NOTHING_KEPT, [], []]
  const live = kept.posts.filter((post) => !post.gone)
  const shown = shownPosts(showable(kept.posts), kept.blocks)
  const perModel = new Map<
    string,
    { model: string; modelName: string; kept: number; shown: number }
  >()
  for (const post of live) {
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
    kept: live.length,
    shown: shown.length,
    gone: kept.posts.length - live.length,
    notLoaded: live.filter((post) => !post.loaded).length,
    seen: seen?.count ?? 0,
    limits: {
      perModelAndCategory: KEEP_PER_MODEL,
      perAuthor: KEEP_PER_AUTHOR,
      minLikes: MIN_LIKES,
      minPoints: MIN_POINTS,
    },
    models: [...perModel.values()].toSorted((left, right) => right.kept - left.kept),
    blockedPosts: kept.blocks.posts,
    blockedAuthors: kept.blocks.authors,
    runs: runs.map(({ id: _id, model, ...run }) => ({ ...run, ...(model ? { model } : {}) })),
  }
}
