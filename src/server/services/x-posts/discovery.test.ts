import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"

import { searchSite } from "./discovery"
import type { Entry, Release } from "./releases"
import type { Site } from "./site"
import { SITES } from "./sites"
import { releasesOf } from "./test-releases"

function model(id: string, name: string, releaseDate: string, extra: Partial<Entry> = {}): Entry {
  return { id, name, vendor: "openai", releaseDate, makes: null, ...extra }
}

const DAY = 24 * 60 * 60 * 1000
const MEDIA = ["image", "video", "text-to-speech", "speech-to-speech", "speech-to-text"] as const
const isoDay = (day: number) => new Date(day * DAY).toISOString().slice(0, 10)

/** Today, as a day since the epoch and a moment within it. */
const today = fc.record({
  day: fc.integer({ min: 20_000, max: 21_000 }),
  within: fc.nat({ max: DAY - 1 }),
})

const releaseOf = (entry: Entry) => releasesOf([entry]).all[0]

const rankedArb = fc.array(
  fc.record({
    name: fc.constantFrom("GPT-6.2 Astra", "Claude Opus 5.5", "Claude Haiku 5", "MAGI-2"),
    age: fc.oneof(fc.integer({ min: 0, max: 90 }), fc.constant(null)),
    makes: fc.constantFrom(null, ...MEDIA),
    kept: fc.nat(5),
  }),
  { maxLength: 20 },
)

/** Runs a site's searches without its gaps, answering each with the next of `answers`. */
async function searched(
  site: Site,
  releases: ReadonlyArray<Release>,
  kept: ReadonlyMap<Release, number>,
  now: number,
  answers: ReadonlyArray<number | null> = [null],
) {
  const asked: Array<{ release: Release; query: string; since: number; found: number | null }> = []
  const keptOf = (release: Release) => kept.get(release) ?? 0
  await searchSite({ ...site, gapMs: 0 }, releases, keptOf, now, async (search) => {
    const found = answers[asked.length % answers.length]
    asked.push({ ...search, found })
    return found
  })
  return asked
}

it.prop([today, rankedArb, fc.array(fc.option(fc.nat(10)), { minLength: 1, maxLength: 5 })])(
  "searches X at most 15 times, for the releases with under 3 examples first, and in other words only after a search that found few posts",
  async ({ day, within }, ranked, answers) => {
    const releases = ranked.map(({ name, makes }, index) =>
      releaseOf(model(`m${index}`, name, "", { makes })),
    )
    const kept = new Map(releases.map((release, index) => [release, ranked[index].kept]))
    const enough = (release: Release) => (kept.get(release) ?? 0) >= 3
    const asked = await searched(SITES.x, releases, kept, day * DAY + within, answers)

    const order = [...releases.filter((each) => !enough(each)), ...releases.filter(enough)]
    const turns = [...new Set(asked.map(({ release }) => release))]
    expect(turns).toEqual(order.slice(0, turns.length))
    if (turns.length < order.length) expect(asked).toHaveLength(15)
    expect(asked.length).toBeLessThanOrEqual(15)
    for (const release of turns) {
      const [first, second, ...more] = asked.filter((each) => each.release === release)
      expect(more).toEqual([])
      const few = first.found != null && first.found <= 5
      if (second) expect(few && second.query !== first.query).toBe(true)
      else if (few) expect(first).toBe(asked.at(-1))
    }
  },
)

it.prop([today, rankedArb, fc.option(fc.nat(10))])(
  "searches Bluesky and Hacker News for every release in its order, every way whatever a search finds, from the day before it came out",
  async ({ day, within }, ranked, found) => {
    const now = day * DAY + within
    const releases = ranked.map(({ name, age }, index) =>
      releaseOf(model(`m${index}`, name, age == null ? "" : isoDay(day - age))),
    )
    const kept = new Map(releases.map((release, index) => [release, ranked[index].kept]))
    for (const site of [SITES.bluesky, SITES.hn]) {
      const asked = await searched(site, releases, kept, now, [found])
      expect(asked.map(({ release, query, since }) => ({ release, query, since }))).toEqual(
        releases.flatMap((release, index) => {
          const { age } = ranked[index]
          const since = Math.max(now - 30 * DAY, age == null ? 0 : (day - age - 1) * DAY)
          return site.queries(release, now).map((query) => ({ release, query, since }))
        }),
      )
    }
  },
)
