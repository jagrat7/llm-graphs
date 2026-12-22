import { z } from "zod"

import {
  BLUESKY_MENTIONS_KEY,
  DAY_MS,
  HACKER_NEWS_MENTIONS_KEY,
  YEAR_MS,
} from "#/packages/contracts"

import { sharedSourceCache } from "../../cache/cache"
import { ModelsDevProvider } from "../../providers/models-dev/models-dev"
import type { ModelsDevModel } from "../../providers/models-dev/models-dev.types"
import type { DroppedRow } from "../../providers/provider.types"
import type { UsageBoard, UsageSource, UsageSourceName } from "../usage.types"

const BLUESKY_SEARCH = "https://api.bsky.app/xrpc/app.bsky.feed.searchPosts"
const HN_SEARCH = "https://hn.algolia.com/api/v1/search"
const DAYS = 7
const MAX_MODELS = 300
/** How many models a refresh searches for at once, which bounds its load on the site. */
const MODELS_AT_ONCE = 4
const MAX_FAILED_SHARE = 0.2
const REQUEST_TIMEOUT_MS = 10_000
const RETRIES = 4
const FIRST_BACKOFF_MS = 1_000

const blueskySchema = z.object({ hitsTotal: z.number().int().nonnegative() })
const hnSchema = z.object({ nbHits: z.number().int().nonnegative() })

export type MentionsRow = {
  /** `creator/model`, as the catalog has it. */
  id: string
  name: string
  count: number
}

export type MentionsPayload = {
  /** The first day counted. */
  from: string
  /** The last day counted. */
  to: string
  rows: Array<MentionsRow>
  dropped: Array<DroppedRow>
}

async function searchJson(label: string, url: string, params: Record<string, string>) {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(`${url}?${new URLSearchParams(params)}`, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (response.ok) return (await response.json()) as unknown
    if (response.status !== 429 || attempt === RETRIES) {
      throw new Error(`${label} returned ${response.status}`)
    }
    await new Promise((resolve) => setTimeout(resolve, FIRST_BACKOFF_MS * 2 ** attempt))
  }
}

export async function blueskyCount(phrase: string, since: number, until: number) {
  const answer = await searchJson("Bluesky", BLUESKY_SEARCH, {
    q: `"${phrase}"`,
    limit: "1",
    since: new Date(since).toISOString(),
    until: new Date(until).toISOString(),
  })
  return blueskySchema.parse(answer).hitsTotal
}

async function hnCount(phrase: string, since: number, until: number) {
  const answer = await searchJson("Hacker News", HN_SEARCH, {
    query: `"${phrase}"`,
    // Algolia reads quotes as an exact phrase only with its advanced syntax.
    advancedSyntax: "true",
    tags: "(story,comment)",
    numericFilters: `created_at_i>=${since / 1000},created_at_i<${until / 1000}`,
    hitsPerPage: "0",
  })
  return hnSchema.parse(answer).nbHits
}

/** Names that posts use for something else: a recipe's step, a comic's issue, a planet's degree. */
export const EVERYDAY_PHRASES = new Set(["arrow 2", "mercury 2", "mercury 3", "step 5", "toast 1"])

const day = (time: number) => new Date(time).toISOString().slice(0, 10)

/** A name with a version and more than one part, so a post using it means this model. */
const isSpecific = (name: string) => /\d/.test(name) && /[\s-]/.test(name)

/** The models worth searching for, newest first, each with the phrase to search. */
export function searchedModels(models: ReadonlyArray<ModelsDevModel>, releasedSince: string) {
  const byPhrase = new Map<string, { model: ModelsDevModel; phrase: string }>()
  const candidates = models
    .filter((model) => (model.release_date ?? "") >= releasedSince)
    .map((model) => ({ model, phrase: model.name.replace(/\s*\([^)]*\)/g, "").trim() }))
    // Of the entries that share a phrase, the one named exactly so, then the shortest id, wins.
    .toSorted(
      (a, b) =>
        Number(a.model.name !== a.phrase) - Number(b.model.name !== b.phrase) ||
        a.model.id.length - b.model.id.length ||
        a.model.id.localeCompare(b.model.id),
    )

  for (const candidate of candidates) {
    const key = candidate.phrase.toLowerCase().replaceAll("-", " ")
    if (!isSpecific(candidate.phrase) || EVERYDAY_PHRASES.has(key)) continue
    if (!byPhrase.has(key)) byPhrase.set(key, candidate)
  }

  return [...byPhrase.values()]
    .toSorted(
      (a, b) =>
        (b.model.release_date ?? "").localeCompare(a.model.release_date ?? "") ||
        a.model.id.localeCompare(b.model.id),
    )
    .slice(0, MAX_MODELS)
}

/** `claude opus 5.5` for `Claude Opus 5`: the later versions that extend a phrase after a dot. */
export function pointReleases(phrase: string, names: ReadonlyArray<string>) {
  const stem = `${phrase.toLowerCase()}.`
  const releases = names.flatMap((name) => {
    const lower = name.toLowerCase()
    const minor = lower.startsWith(stem) ? /^\d+/.exec(lower.slice(stem.length))?.[0] : undefined
    return minor ? [stem + minor] : []
  })
  return [...new Set(releases)]
}

/**
 * Hacker News's hits less those for each point release, which Algolia's phrase also finds. It
 * never goes below 0.
 */
export function hackerNewsCount(hits: number, releases: ReadonlyArray<number>) {
  return Math.max(
    0,
    releases.reduce((left, release) => left - release, hits),
  )
}

/** What one site's search needs: the week's bounds and the catalog's names. */
type Search = { since: number; until: number; names: ReadonlyArray<string> }

/**
 * How many posts on one site name each recent model over the last full week. It has no board of
 * its own, so it asks for the catalog's models.
 */
abstract class MentionsSource implements UsageSource<MentionsPayload> {
  abstract readonly name: UsageSourceName
  abstract readonly displayName: string
  abstract readonly href: string
  abstract readonly cacheKey: string
  readonly kind = "mentions"
  /** Refetched once its cached copy is a day old. */
  readonly refreshWindowMs = DAY_MS
  /** Hundreds of searches, minutes in all: no request waits on them. */
  readonly fillsInBackground = true

  /** A search for one phrase, made once per refresh. */
  protected abstract counter(search: Search): (phrase: string) => Promise<number>

  async fetchPayload(): Promise<MentionsPayload> {
    const catalog = await sharedSourceCache().read(new ModelsDevProvider())
    if (!catalog) throw new Error(`${this.displayName} has no model catalog to search for`)

    const until = Math.floor(Date.now() / DAY_MS) * DAY_MS
    const since = until - DAYS * DAY_MS
    const models = searchedModels(catalog.payload.rows, day(until - YEAR_MS))
    const count = this.counter({
      since,
      until,
      names: catalog.payload.rows.map((model) => model.name),
    })

    const rows: Array<MentionsRow> = []
    const dropped: Array<DroppedRow> = []
    const queue = [...models]
    const mostFailures = models.length * MAX_FAILED_SHARE
    const worker = async () => {
      // Once too many have failed the refresh is lost, so the rest are left unasked.
      while (dropped.length <= mostFailures) {
        const next = queue.shift()
        if (!next) return
        const { id, name } = next.model
        try {
          const posts = await count(next.phrase)
          if (posts > 0) rows.push({ id, name, count: posts })
        } catch (error) {
          dropped.push({ id, reason: error instanceof Error ? error.message : String(error) })
        }
      }
    }
    await Promise.all(Array.from({ length: MODELS_AT_ONCE }, worker))

    if (dropped.length > mostFailures) {
      throw new Error(
        `${this.displayName} couldn't search ${dropped.length} of ${models.length} models: ${dropped[0].reason}`,
      )
    }

    return {
      from: day(since),
      to: day(until - DAY_MS),
      rows: rows.toSorted((a, b) => a.id.localeCompare(b.id)),
      dropped,
    }
  }

  boards({ from, to, rows }: MentionsPayload): Array<UsageBoard> {
    return [
      {
        source: this.name,
        kind: this.kind,
        category: null,
        unit: "posts",
        cadence: null,
        days: [],
        window: { from, to },
        asOf: to,
        rows: rows
          .map((row) => ({
            id: row.id,
            name: row.name,
            maker: row.id.split("/")[0] ?? null,
            value: row.count,
          }))
          .toSorted((a, b) => b.value - a.value || a.id.localeCompare(b.id)),
      },
    ]
  }
}

/** Bluesky posts naming each recent model. */
export class BlueskyMentions extends MentionsSource {
  readonly name = "bluesky"
  readonly displayName = "Bluesky"
  readonly href = "https://bsky.app/search"
  readonly cacheKey = BLUESKY_MENTIONS_KEY

  protected counter({ since, until }: Search) {
    return (phrase: string) => blueskyCount(phrase, since, until)
  }
}

/** Hacker News stories and comments naming each recent model. */
export class HackerNewsMentions extends MentionsSource {
  readonly name = "hackerNews"
  readonly displayName = "Hacker News"
  readonly href = "https://hn.algolia.com/"
  readonly cacheKey = HACKER_NEWS_MENTIONS_KEY

  protected counter({ since, until, names }: Search) {
    const hits = new Map<string, Promise<number>>()
    const hn = (phrase: string) => {
      const key = phrase.toLowerCase()
      const count = hits.get(key) ?? hnCount(phrase, since, until)
      hits.set(key, count)
      return count
    }
    return async (phrase: string) => {
      // Algolia splits a version at its dot, so "Claude Opus 5" also finds every "Claude Opus 5.5".
      const own = await hn(phrase)
      const releases = await Promise.all(pointReleases(phrase, names).map(hn))
      return hackerNewsCount(own, releases)
    }
  }
}
