import { DAY_MS, MENTIONS_AT_ONCE, NEW_MODEL_MS } from "#/packages/contracts"

import type { DiscoveryModel } from "./discovery"
import { extendsKey, knownDate, type Release } from "./releases"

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
  const found = new Map<string, number>()
  const queue = [...fresh]
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      found.set(next.key, await count(next.says))
    }
  }
  await Promise.all(Array.from({ length: MENTIONS_AT_ONCE }, worker))

  const own = new Map<string, number>()
  for (const { key } of fresh.toSorted((a, b) => b.key.length - a.key.length)) {
    const longer = [...own].filter(([other]) => extendsKey(other, key))
    const shared = longer.reduce((sum, [, posts]) => sum + posts, 0)
    own.set(key, Math.max(0, (found.get(key) ?? 0) - shared))
  }

  return fresh.toSorted(
    (left, right) =>
      (own.get(right.key) ?? 0) - (own.get(left.key) ?? 0) ||
      knownDate(right.model).localeCompare(knownDate(left.model)),
  )
}

/** What posts showing each kind of output say. Several take turns, one a day. */
const WORDINGS: Record<NonNullable<DiscoveryModel["makes"]> | "text", ReadonlyArray<string>> = {
  text: [
    "(game OR three.js OR html OR animation OR demo)",
    '("one-shot" OR "built with" OR "made with" OR "wrote")',
  ],
  image: ['(prompt OR "made with" OR generated)'],
  video: ['(prompt OR "made with" OR generated)'],
  "text-to-speech": ["(voice OR narration OR listen)"],
  "speech-to-speech": ['("voice mode" OR conversation OR demo)'],
  "speech-to-text": ["(transcript OR transcribed OR captions)"],
}

function wordingFor(model: DiscoveryModel, now: number) {
  const wordings = WORDINGS[model.makes ?? "text"]
  return wordings[Math.floor(now / DAY_MS) % wordings.length]
}

/**
 * X's searches for a release, best first: its name's words in any order, then its exact name. A
 * loose search finds more posts of a writing model and next to none of one that makes media, so
 * those are asked for by name first. Asking for "Astra 6.3" as well kept no more posts.
 */
export function xQueries({ says, model }: Release, now: number) {
  const queries = [says, `"${says}"`].map((name) => `${name} ${wordingFor(model, now)}`)
  return model.makes ? queries.toReversed() : queries
}

/**
 * Searches for the words of a release's name in any order. Its first word gets left out where the
 * rest has a point version to tell it by, as in "Astra 6.3" for GPT-6.3 Astra.
 */
export function looseQueries({ says }: Release) {
  const words = says.split(/[\s_-]+/)
  const rest = words.slice(1)
  const telling = rest.some((word) => /\d\.\d/.test(word)) && rest.some((word) => !/\d/.test(word))
  return (telling ? [words, rest] : [words]).map((asked) => asked.join(" "))
}
