import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"

import { knownDate, type Entry, type Release } from "./releases"
import { releasesOf } from "./test-releases"
import { releasesToSearch, trendingReleases } from "./trending"

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.parse("2026-12-22")
const TELLING = ["Muse Image", "Muse Image 2", "Muse Image 2 Pro", "GPT-6.3 Astra", "Gemini Helium"]
const VAGUE = ["Studio", "Step 5"]

const isoDay = (age: number) => new Date(NOW - age * DAY).toISOString().slice(0, 10)

const modelsArb = fc
  .array(
    fc.record({
      name: fc.constantFrom(...TELLING, ...VAGUE),
      age: fc.oneof(fc.integer({ min: 0, max: 200 }), fc.constant(null)),
      datedBy: fc.constantFrom("board", "board", "OpenRouter"),
      makes: fc.constantFrom(null, "image", "video"),
    }),
    { maxLength: 15 },
  )
  // A model a board lists isn't taken from OpenRouter too.
  .map((made) =>
    made.filter(
      (model) =>
        model.datedBy === "board" ||
        !made.some((other) => other !== model && other.name === model.name),
    ),
  )
/** How many posts name each model and no longer name. */
const mentionsArb = fc.record(
  Object.fromEntries([...TELLING, ...VAGUE].map((name) => [name, fc.nat(5)])),
)

it.prop([modelsArb, mentionsArb])(
  "ranks new models by the posts that name them and not a longer name, then newest, one per name",
  async (made, mentions) => {
    const models = made.map(({ name, age, datedBy, makes }, index): Entry => {
      const date = age == null ? null : isoDay(age)
      const dates =
        datedBy === "board" || date == null
          ? { releaseDate: date }
          : { releaseDate: null, listedAt: date }
      return { id: `m${"x".repeat(index)}`, name, vendor: null, makes, ...dates }
    })
    // A site's phrase search finds every longer name that starts with the phrase.
    const found = (phrase: string) =>
      Object.entries(mentions)
        .filter(([name]) => name === phrase || name.startsWith(`${phrase} `))
        .reduce((sum, [, posts]) => sum + posts, 0)
    const isNew = (index: number) => {
      const { age, makes } = made[index]
      return age == null ? makes != null : age <= 90
    }

    const { all } = releasesOf(models)
    const releases = await trendingReleases(all, NOW, async (phrase) => found(phrase))
    const ranked = releases.map((release) => release.model)

    const names = ranked.map((model) => model.name)
    const eligible = made.flatMap(({ name }, index) =>
      isNew(index) && TELLING.includes(name) ? [name] : [],
    )
    expect(names.toSorted()).toEqual([...new Set(eligible)].toSorted())

    // Posts naming a model that isn't ranked count for the longest ranked name it starts with.
    const credited = (name: string) =>
      names
        .filter((ranking) => name === ranking || name.startsWith(`${ranking} `))
        .toSorted((left, right) => right.length - left.length)[0]
    const own = (name: string) =>
      Object.entries(mentions)
        .filter(([other]) => credited(other) === name)
        .reduce((sum, [, posts]) => sum + posts, 0)
    const keys = ranked.map((model) => [own(model.name), knownDate(model)] as const)
    keys.slice(1).forEach(([posts, date], index) => {
      const [before, dateBefore] = keys[index]
      expect(before).toBeGreaterThanOrEqual(posts)
      if (before === posts) expect(dateBefore >= date).toBe(true)
    })
  },
)

const SPEECH = ["text-to-speech", "speech-to-speech", "speech-to-text"] as const

const rankedArb = (makes: fc.Arbitrary<Entry["makes"]>, length: fc.ArrayConstraints) =>
  fc.array(
    fc.record({
      makes,
      kept: fc.nat(5),
      searchedAt: fc.option(fc.nat(5).map(isoDay), { nil: undefined }),
    }),
    { ...length, size: "max" },
  )

it.prop([
  rankedArb(fc.constantFrom(null, "image", "video"), { minLength: 17, maxLength: 20 }),
  rankedArb(fc.constantFrom(null, ...SPEECH), { maxLength: 15 }),
])(
  "searches for the 20 most mentioned, after the speech model due a turn of each kind they lack",
  (crowd, rest) => {
    const models = [...crowd, ...rest]
    const trending = models.map(
      ({ makes }, index) =>
        releasesOf([
          { id: `m${index}`, name: `Nova ${index}`, vendor: null, releaseDate: null, makes },
        ]).all[0],
    )
    const about = new Map(trending.map((release, index) => [release, models[index]]))
    const kept = (release: Release) => about.get(release)?.kept ?? 0
    const searchedAt = (release: Release) => about.get(release)?.searchedAt
    const searched = releasesToSearch(trending, kept, searchedAt)

    const top = trending.slice(0, 20)
    const turns = searched.slice(0, searched.length - top.length)
    expect(searched.slice(turns.length)).toEqual(top)
    expect(new Set(searched).size).toBe(searched.length)
    for (const kind of SPEECH) {
      const makes = (release: Release) => release.model.makes === kind
      const due = trending.filter((release) => makes(release) && kept(release) < 3)
      const [turn, ...more] = turns.filter(makes)
      expect(more).toEqual([])
      expect(turn != null).toBe(!top.some(makes) && due.length > 0)
      if (!turn) continue
      expect(due).toContain(turn)
      const last = searchedAt(turn) ?? ""
      for (const other of due) {
        const otherLast = searchedAt(other) ?? ""
        expect(last <= otherLast).toBe(true)
        if (last === otherLast)
          expect(trending.indexOf(turn)).toBeLessThanOrEqual(trending.indexOf(other))
      }
    }
    expect(turns.every(({ model }) => SPEECH.some((kind) => kind === model.makes))).toBe(true)
  },
)
