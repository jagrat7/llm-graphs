import {
  ENOUGH_EXAMPLES,
  MENTIONS_AT_ONCE,
  NEW_MODEL_MS,
  TRENDING_MODELS,
} from "#/packages/contracts"

import { MEDIA_CATEGORIES } from "./examples"
import { furtherVersion, knownDate, type Release } from "./releases"

/** The arenas date few of the media models they rank, so one without a date may be new. */
function mayBeNew({ entries }: Release, now: number) {
  return entries.some((entry) => {
    const age = now - Date.parse(knownDate(entry))
    return Number.isNaN(age) ? entry.makes != null : age >= 0 && age <= NEW_MODEL_MS
  })
}

/**
 * The new releases people post about, most mentioned first by `count`, then newest. A search for
 * "Muse Image" also finds "Muse Image 2", so a name's count leaves out the longer names it starts.
 */
export async function trendingReleases(
  releases: ReadonlyArray<Release>,
  now: number,
  count: (phrase: string) => Promise<number>,
): Promise<Array<Release>> {
  const fresh = releases.filter((release) => release.telling && mayBeNew(release, now))
  const found = new Map<Release, number>()
  const queue = [...fresh]
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      found.set(next, await count(next.says))
    }
  }
  await Promise.all(Array.from({ length: MENTIONS_AT_ONCE }, worker))

  const own = new Map<Release, number>()
  for (const release of fresh.toSorted((a, b) => b.key.length - a.key.length)) {
    const longer = [...own].filter(([other]) => furtherVersion(other, release))
    const shared = longer.reduce((sum, [, posts]) => sum + posts, 0)
    own.set(release, Math.max(0, (found.get(release) ?? 0) - shared))
  }

  return fresh.toSorted(
    (left, right) =>
      (own.get(right) ?? 0) - (own.get(left) ?? 0) ||
      knownDate(right.model).localeCompare(knownDate(left.model)),
  )
}

const SPEECH = MEDIA_CATEGORIES.filter((kind) => kind.includes("speech"))

/**
 * The most mentioned of the `trending` releases, after one for each kind of speech none of them
 * makes: of that kind's releases short of examples, the one searched for longest ago or never.
 */
export function releasesToSearch(
  trending: ReadonlyArray<Release>,
  kept: (release: Release) => number,
  searchedAt: (release: Release) => string | undefined,
): Array<Release> {
  const top = trending.slice(0, TRENDING_MODELS)
  const turns = SPEECH.filter((kind) => top.every(({ model }) => model.makes !== kind)).flatMap(
    (kind) =>
      trending
        .filter((release) => release.model.makes === kind && kept(release) < ENOUGH_EXAMPLES)
        .toSorted((a, b) => (searchedAt(a) ?? "").localeCompare(searchedAt(b) ?? ""))
        .slice(0, 1),
  )
  return [...turns, ...top]
}
