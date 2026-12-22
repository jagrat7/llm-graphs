import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"

import { searchesOf } from "./discovery"
import type { Entry, Release } from "./releases"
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

it.prop([today, rankedArb])(
  "searches each site for the releases it's given, in their order, by the name people use: X inside its allowance, those with under 3 examples first",
  ({ day, within }, ranked) => {
    const now = day * DAY + within
    const releases = ranked.map(({ name, age, makes: kind }, index) =>
      releaseOf(model(`m${index}`, name, age == null ? "" : isoDay(day - age), { makes: kind })),
    )
    const phrases = ranked.map(({ name }) => `"${name.replace(/^Claude /, "")}"`)
    const kept = new Map(releases.map((release, index) => [release, ranked[index].kept]))

    const keptOf = (release: Release) => kept.get(release) ?? 0

    const onX = searchesOf(SITES.x, releases, keptOf, now)
    const wanting = releases.filter((release) => (kept.get(release) ?? 0) < 3)
    const covered = releases.filter((release) => (kept.get(release) ?? 0) >= 3)
    expect(onX.map(({ release }) => release)).toEqual([...wanting, ...covered].slice(0, 15))
    for (const { release, query } of onX) {
      expect(query.startsWith(`${phrases[releases.indexOf(release)]} `)).toBe(true)
    }

    for (const site of [SITES.bluesky, SITES.hn]) {
      const searches = searchesOf(site, releases, keptOf, now)
      expect(searches.map(({ release }) => release)).toEqual(releases)
      expect(searches.map(({ query }) => query)).toEqual(phrases)
      searches.forEach(({ since }, index) => {
        const age = ranked[index].age
        const released = age == null ? null : (day - age - 1) * DAY
        expect(since).toBe(Math.max(now - 30 * DAY, released ?? 0))
      })
    }
  },
)

it.prop([today])(
  "words an X search for what the model makes, and changes a writing model's words from one day to the next",
  ({ day }) => {
    const wordsOn = (offset: number, kind: Entry["makes"]) =>
      searchesOf(
        SITES.x,
        [releaseOf(model("muse", "Muse Wonder", "2026-11-17", { makes: kind }))],
        () => 0,
        (day + offset) * DAY,
      )[0]?.query
    expect(wordsOn(0, null)).not.toBe(wordsOn(1, null))
    for (const kind of MEDIA) {
      expect([0, 1].map((offset) => wordsOn(offset, null))).not.toContain(wordsOn(0, kind))
    }
  },
)
