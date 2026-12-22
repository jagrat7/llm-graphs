import { env } from "#/env"
import {
  DAY_MS,
  ENOUGH_EXAMPLES,
  LOOK_BACK_MS,
  MENTIONS_MS,
  TRENDING_MODELS,
} from "#/packages/contracts"

import { blueskyCount } from "../usage/mentions/mentions"
import { openIntake, type DiscoveryReport } from "./intake"
import { knownDate, type Release, type Releases } from "./releases"
import type { Site } from "./site"
import { SITES } from "./sites"
import { messageOf } from "./steps"
import { trendingReleases } from "./trending"

/** From the day before a model came out, but a month back at most. */
function searchSince({ model }: Release, now: number) {
  const known = Date.parse(knownDate(model))
  return Math.max(now - LOOK_BACK_MS, Number.isNaN(known) ? 0 : known - DAY_MS)
}

/**
 * One search of a site per release. A site that allows only a few searches gets the releases with
 * few examples `kept` so far first.
 */
export function searchesOf(
  site: Site,
  ranked: ReadonlyArray<Release>,
  kept: (release: Release) => number,
  now: number,
) {
  const covered = (release: Release) => Number(kept(release) >= ENOUGH_EXAMPLES)
  const chosen =
    site.allowance == null
      ? ranked
      : ranked.toSorted((left, right) => covered(left) - covered(right)).slice(0, site.allowance)
  return chosen.map((release) => ({
    release,
    query: site.query(release, now),
    since: searchSince(release, now),
  }))
}

const after = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Searches X, Bluesky and Hacker News for the most mentioned new models, screens new posts with
 * Jev, and keeps the sure outputs. X is searched only with a Firecrawl key.
 */
export async function discover(releases: Releases, now = Date.now()): Promise<DiscoveryReport> {
  const intake = await openIntake("search", releases, now)
  const { report, steps } = intake
  await intake.rejudge()
  const trending = await trendingReleases(releases.all, now, async (words) => {
    try {
      const posts = await blueskyCount(words, now - MENTIONS_MS, now)
      steps.worked("Counting mentions")
      return posts
    } catch (error) {
      steps.failed("Counting mentions", error)
      return 0
    }
  })
  const ranked = trending.slice(0, TRENDING_MODELS)

  const { x, ...free } = SITES
  if (!env.FIRECRAWL_API_KEY) report.errors.push("No FIRECRAWL_API_KEY, so X wasn't searched")
  const sites = [...(env.FIRECRAWL_API_KEY ? [x] : []), ...Object.values(free)]
  const searches = sites.flatMap((site) =>
    searchesOf(site, ranked, intake.keptFor, now).map(async ({ release, query, since }, index) => {
      // Started a gap apart rather than one after another, so a slow answer doesn't add to the wait.
      await after(index * site.gapMs)
      try {
        const found = await site.search(query, since)
        report.searches++
        steps.worked(`Searching ${site.name}`)
        intake.offer(found, release.model)
      } catch (error) {
        steps.failed(`Searching ${site.name}`, error)
        report.errors.push(`${site.name} ${query}: ${messageOf(error)}`)
      }
    }),
  )
  await Promise.all(searches)
  return intake.finish({ searched: ranked })
}
