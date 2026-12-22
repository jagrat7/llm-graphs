import { DAY_MS, MENTIONS_AT_ONCE, NEW_MODEL_MS } from "#/packages/contracts"

import { furtherVersion, knownDate, type Entry, type Release } from "./releases"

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

/** What posts showing each kind of output say. Several take turns, one a day. */
const WORDINGS: Record<NonNullable<Entry["makes"]> | "text", ReadonlyArray<string>> = {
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

export function wordingFor(model: Entry, now: number) {
  const wordings = WORDINGS[model.makes ?? "text"]
  return wordings[Math.floor(now / DAY_MS) % wordings.length]
}
