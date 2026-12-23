import { env } from "#/env"
import {
  DAY_MS,
  ENOUGH_EXAMPLES,
  LOOK_BACK_MS,
  MENTIONS_MS,
  THIN_SEARCH,
} from "#/packages/contracts"

import { blueskyCount } from "../usage/mentions/mentions"
import { openIntake, type DiscoveryReport } from "./intake"
import { knownDate, type Release, type Releases } from "./releases"
import type { Site } from "./site"
import { SITES } from "./sites"
import { messageOf } from "./steps"
import { releasesToSearch, trendingReleases } from "./trending"

/** From the day before a model came out, but a month back at most. */
function searchSince({ model }: Release, now: number) {
  const known = Date.parse(knownDate(model))
  return Math.max(now - LOOK_BACK_MS, Number.isNaN(known) ? 0 : known - DAY_MS)
}

const after = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

type Search = { release: Release; query: string; since: number }

/**
 * Searches a site for each release, a gap apart. `ask` answers how many posts a search found, or
 * null when it failed. A site with an allowance gets the releases with few examples `kept` so far
 * first, and is asked for one in other words only after a search that found few posts.
 */
export async function searchSite(
  site: Site,
  ranked: ReadonlyArray<Release>,
  kept: (release: Release) => number,
  now: number,
  ask: (search: Search) => Promise<number | null>,
) {
  const rationed = site.allowance != null
  const covered = (release: Release) => Number(rationed && kept(release) >= ENOUGH_EXAMPLES)
  let left = site.allowance ?? Infinity
  let gap: Promise<unknown> = Promise.resolve()
  const asked: Array<Promise<number | null>> = []
  for (const release of ranked.toSorted((a, b) => covered(a) - covered(b))) {
    for (const query of site.queries(release, now)) {
      if (left-- === 0) return
      await gap
      gap = after(site.gapMs)
      const answer = ask({ release, query, since: searchSince(release, now) })
      asked.push(answer)
      // A free site isn't waited for, so a slow answer doesn't hold up the next search.
      if (!rationed) continue
      const found = await answer
      if (found == null || found > THIN_SEARCH) break
    }
  }
  await Promise.all(asked)
}

/**
 * Searches X, Bluesky and Hacker News for the most mentioned new models and a speech model of each
 * kind, screens new posts with Jev, and keeps the sure outputs. X is searched only with a Firecrawl
 * key.
 */
export async function discover(releases: Releases, now = Date.now()): Promise<DiscoveryReport> {
  const intake = await openIntake("search", releases, now)
  const { report, steps } = intake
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
  const searchedAt = await intake.searchedAt()
  const ranked = releasesToSearch(trending, intake.keptFor, ({ model }) =>
    searchedAt.get(model.name),
  )

  const { x, ...free } = SITES
  if (!env.FIRECRAWL_API_KEY) report.errors.push("No FIRECRAWL_API_KEY, so X wasn't searched")
  const sites = [...(env.FIRECRAWL_API_KEY ? [x] : []), ...Object.values(free)]
  await Promise.all(
    sites.map((site) =>
      searchSite(site, ranked, intake.keptFor, now, async ({ release, query, since }) => {
        try {
          const found = await site.search(query, since)
          report.searches++
          steps.worked(`Searching ${site.name}`)
          intake.offer(found, release.model)
          return found.length
        } catch (error) {
          steps.failed(`Searching ${site.name}`, error)
          report.errors.push(`${site.name} ${query}: ${messageOf(error)}`)
          return null
        }
      }),
    ),
  )
  return intake.finish({ searched: ranked })
}
