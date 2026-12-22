import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"

import type { DiscoveryModel } from "./discovery"
import { knownDate, releasesOf } from "./releases"
import { looseQueries, trendingReleases, xQueries } from "./trending"

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.parse("2026-12-22")
const TELLING = ["Muse Image", "Muse Image 2", "Muse Image 2 Pro", "GPT-6.3 Astra", "Gemini Helium"]
const VAGUE = ["Studio", "Step 5"]

const isoDay = (age: number) => new Date(NOW - age * DAY).toISOString().slice(0, 10)

const modelsArb = fc.array(
  fc.record({
    name: fc.constantFrom(...TELLING, ...VAGUE),
    age: fc.oneof(fc.integer({ min: 0, max: 200 }), fc.constant(null)),
    datedBy: fc.constantFrom("board", "OpenRouter"),
    makes: fc.constantFrom(null, "image", "video"),
  }),
  { maxLength: 15 },
)
/** How many posts name each model and no longer name. */
const mentionsArb = fc.record(
  Object.fromEntries([...TELLING, ...VAGUE].map((name) => [name, fc.nat(5)])),
)

it.prop([modelsArb, mentionsArb])(
  "ranks new models by the posts that name them and not a longer name, then newest, one per name",
  async (made, mentions) => {
    const models = made.map(({ name, age, datedBy, makes }, index): DiscoveryModel => {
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

/** Whether a post with these words answers a search for words in any order. */
const answers = (query: string, post: string) => {
  const words = post.toLowerCase().split(/[\s-]+/)
  return query
    .toLowerCase()
    .split(/[\s-]+/)
    .every((word) => words.includes(word))
}
const releaseNamed = (name: string, makes: DiscoveryModel["makes"] = null) =>
  releasesOf([{ id: "m", name, vendor: null, releaseDate: null, makes }]).all[0]

it.prop([
  fc.constantFrom("GPT", "Muse", "Kimi", "Gemini", "Claude"),
  fc.constantFrom("6.3", "K3.2", "4", "5.6"),
  fc.constantFrom("Astra", "Flash", "Opus"),
  fc.constantFrom(" ", "-"),
  fc.boolean(),
])(
  "finds posts that say a name's words in another order, and leaves its first word out only when a word and a point version are left",
  (family, version, word, joint, versionLast) => {
    const rest = versionLast ? [word, version] : [version, word]
    const queries = looseQueries(releaseNamed([family, ...rest].join(joint)))
    const found = (post: string) => queries.some((query) => answers(query, post))
    expect(found(`${word} ${version} by ${family}`)).toBe(true)
    if (family !== "Claude") expect(found(`${word} ${version}`)).toBe(version.includes("."))
    expect(found(`${family} ${version}`)).toBe(false)
    expect(found(`${family} ${word}`)).toBe(false)
  },
)

it.prop([
  fc.constantFrom("Muse Video 2", "Opus 5.6"),
  fc.constantFrom(null, "image", "video"),
  fc.nat(400),
])(
  "asks X both loosely and by exact name, exactly first for a model that makes media, and changes a writing model's other words daily",
  (name, makes, day) => {
    const release = releaseNamed(name, makes)
    const today = xQueries(release, NOW + day * DAY)
    expect(today.map((query) => query.startsWith(`"${name}" `))).toEqual(
      makes ? [true, false] : [false, true],
    )
    if (!makes) expect(today).not.toEqual(xQueries(release, NOW + (day + 1) * DAY))
  },
)
