import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"

import {
  MIN_P_CATEGORY,
  MIN_P_CREDITED,
  MIN_P_OUTPUT,
  MIN_P_SUITABLE,
  MIN_VISIBLE_EVIDENCE,
  SWITCH_MARGIN,
} from "#/packages/contracts"

import { useDatabase } from "../db/client"

import {
  discoveryStats,
  idOf,
  judge,
  listPosts,
  scheduledHnSearches,
  scheduledSearches,
  setBlocked,
  scheduledBlueskySearches,
  siblings,
  submittedBy,
  toPostLink,
  type DiscoveryModel,
} from "./discovery"
import { blueskyLink } from "./bluesky"
import { hnItemUrl } from "./hn-posts"

function model(id: string, name: string, releaseDate: string, extra: Partial<DiscoveryModel> = {}) {
  return { id, name, vendor: "openai", releaseDate, makes: null, ...extra }
}

const astra = model("gpt-6-2-astra", "GPT-6.2 Astra", "2026-11-17")
const oldAstra = model("gpt-6-astra", "GPT-6 Astra", "2026-09-22")

const DAY = 24 * 60 * 60 * 1000
const MEDIA = ["image", "video", "text-to-speech", "speech-to-speech", "speech-to-text"] as const
const TEXT_CATEGORIES = ["coding", "agents", "reasoning", "chat", "speed"] as const
const NAMES = ["GPT-6.2 Astra", "Claude Opus 5.5", "Claude Haiku 5", "Gemini 4 Carbon", "MAGI-2"]

const isoDay = (day: number) => new Date(day * DAY).toISOString().slice(0, 10)

/** Today, as a day since the epoch and a moment within it. */
const today = fc.record({
  day: fc.integer({ min: 20_000, max: 21_000 }),
  within: fc.nat({ max: DAY - 1 }),
})

/** Models released `age` days before today, a few still to come, and some with no date to read. */
const releases = fc.array(
  fc.record({
    name: fc.constantFrom(...NAMES),
    age: fc.oneof(fc.integer({ min: -5, max: 120 }), fc.constant(null)),
  }),
  { maxLength: 25 },
)

function lineup(day: number, released: ReadonlyArray<{ name: string; age: number | null }>) {
  return released.map(({ name, age }, index) =>
    model(`m${index}`, name, age == null ? "" : isoDay(day - age)),
  )
}

/** Daily for the first month after release, then weekly until three months. */
const isDue = (age: number | null) =>
  age != null && age >= 0 && age <= 90 && (age <= 30 || age % 7 === 0)

function dueNewestFirst(
  models: ReadonlyArray<DiscoveryModel>,
  released: ReadonlyArray<{ age: number | null }>,
) {
  return models
    .filter((_, index) => isDue(released[index].age))
    .toSorted((left, right) => (right.releaseDate ?? "").localeCompare(left.releaseDate ?? ""))
}

it.prop([today, releases])(
  "searches Bluesky and Hacker News for exactly the models due today, newest first",
  ({ day, within }, released) => {
    const models = lineup(day, released)
    const due = dueNewestFirst(models, released)
    const now = day * DAY + within

    const bluesky = scheduledBlueskySearches(models, now)
    expect(bluesky.map((search) => search.model)).toEqual(due.slice(0, 20))
    for (const search of bluesky) {
      expect(search.query).toBe(`"${search.model.name}"`)
      expect(Date.parse(search.model.releaseDate ?? "") - Date.parse(search.since)).toBe(DAY)
    }

    const hn = scheduledHnSearches(models, now)
    expect([...new Set(hn.map((search) => search.model))]).toEqual(due)
    for (const searched of due) {
      const short = searched.name.replace(/^Claude /, "")
      expect(
        hn.filter((search) => search.model === searched).map((search) => search.query),
      ).toEqual([...new Set([searched.name, short])].map((name) => `"${name}"`))
    }
  },
)

it.prop([today, releases])(
  "stays inside the free X search allowance, newest model first, and searches every due model three ways when few are",
  ({ day, within }, released) => {
    const models = lineup(day, released)
    const due = dueNewestFirst(models, released)
    const searches = scheduledSearches(models, day * DAY + within)

    expect(searches).toHaveLength(Math.min(15, 3 * due.length))
    expect(searches[0]?.model).toBe(due[0])
    for (const search of searches) {
      expect(due).toContain(search.model)
      expect(search.query.startsWith(`"${search.model.name}" `)).toBe(true)
    }
    if (due.length <= 5) {
      for (const searched of due) {
        const queries = searches.filter((search) => search.model.id === searched.id)
        expect(new Set(queries.map((search) => search.query)).size).toBe(3)
      }
    }
  },
)

const family = fc.array(
  fc.record({
    word: fc.constantFrom("GPT", "gpt", "Gemini", "Claude"),
    rest: fc.constantFrom(" 4", "-5.5 Astra", " 6 Carbon"),
    vendor: fc.constantFrom("openai", "google", null),
    day: fc.oneof(fc.integer({ min: 19_000, max: 21_000 }), fc.constant(null)),
  }),
  { minLength: 1, maxLength: 12 },
)

it.prop([family])(
  "weighs a model against its own lab's versions of the same name within a year, both ways",
  (members) => {
    const models = members.map(({ word, rest, vendor, day }, index) =>
      model(`m${index}`, word + rest, day == null ? "" : isoDay(day), { vendor }),
    )

    members.forEach((one, left) => {
      const found = siblings(models[left], models)
      members.forEach((other, right) => {
        const related =
          left !== right &&
          one.vendor === other.vendor &&
          one.word.toLowerCase() === other.word.toLowerCase() &&
          one.day != null &&
          other.day != null &&
          Math.abs(one.day - other.day) < 365
        expect(found.includes(models[right])).toBe(related)
      })
    })
  },
)

const chance = fc.oneof(
  fc.constantFrom(0, 0.05, 0.1, 0.2, 0.3, 0.45, 0.5, 0.69, 0.7, 0.75),
  fc.double({ min: 0, max: 1, noNaN: true }),
)
/** How far a version's credit is ahead of the searched model's. */
const lead = fc.oneof(
  fc.constantFrom(-0.3, -0.05, 0, 0.05, 0.1, 0.15, 0.3),
  fc.double({ min: -1, max: 1, noNaN: true }),
)
const makes = fc.oneof(
  { arbitrary: fc.constant(null), weight: 3 },
  { arbitrary: fc.constantFrom(...MEDIA), weight: 2 },
)

/** A post as Jev screened it, found for a model with up to three versions of its own. */
const screened = fc
  .record({
    verdict: fc.constantFrom("output", "output", "pointer", "news"),
    pOutput: chance,
    pSuitable: chance,
    categories: fc.dictionary(fc.constantFrom(...TEXT_CATEGORIES, ...MEDIA, "music"), chance),
    searchedMakes: makes,
    searchedCredit: fc.option(chance, { nil: undefined }),
    versions: fc.array(fc.record({ makes, lead: fc.option(lead, { nil: undefined }) }), {
      maxLength: 3,
    }),
  })
  .map(({ searchedMakes, searchedCredit, versions: made, ...screen }) => {
    const searched = model("searched", "Searched", "2026-11-01", { makes: searchedMakes })
    const versions = made.map((version, index) =>
      model(`version-${index}`, `Version ${index}`, "2026-06-01", { makes: version.makes }),
    )
    const own = searchedCredit ?? 0
    const credited = Object.fromEntries([
      ...(searchedCredit == null ? [] : [[searched.id, searchedCredit]]),
      ...made.flatMap((version, index) =>
        version.lead == null
          ? []
          : [[versions[index].id, Math.min(1, Math.max(0, own + version.lead))]],
      ),
    ])
    return { screen: { ...screen, credited }, searched, versions }
  })

type Screened = { verdict: string; pOutput: number; pSuitable: number }

/** The same screen, sure enough to keep. */
const assured = <Screen extends Screened>(screen: Screen) => ({
  ...screen,
  verdict: "output",
  pOutput: Math.max(screen.pOutput, MIN_P_OUTPUT),
  pSuitable: Math.max(screen.pSuitable, MIN_P_SUITABLE),
})

const creditOf = (screen: { credited: Record<string, number> }, credited: DiscoveryModel) =>
  screen.credited[credited.id] ?? 0

it.prop([screened])(
  "keeps a sure output under a model it credits, switching only to a version it credits clearly more, in a category that model makes",
  ({ screen: unsure, searched, versions }) => {
    const screen = assured(unsure)
    const verdict = judge(screen, searched, versions)
    if (!verdict) return

    const credit = (credited: DiscoveryModel) => creditOf(screen, credited)
    expect([searched, ...versions]).toContain(verdict.model)
    expect(credit(verdict.model)).toBeGreaterThanOrEqual(MIN_P_CREDITED)
    if (verdict.model === searched) {
      for (const version of versions)
        expect(credit(version)).toBeLessThan(credit(searched) + SWITCH_MARGIN)
    } else {
      expect(versions.every((version) => credit(version) <= credit(verdict.model))).toBe(true)
      expect(
        credit(verdict.model) >= credit(searched) + SWITCH_MARGIN ||
          credit(searched) < MIN_P_CREDITED,
      ).toBe(true)
    }

    const score = screen.categories[verdict.category]
    expect(score).toBeGreaterThanOrEqual(MIN_P_CATEGORY)
    for (const [key, probability] of Object.entries(screen.categories)) {
      if (key !== verdict.category) expect(score).toBeGreaterThan(probability)
    }
    if (verdict.model.makes) expect(verdict.category).toBe(verdict.model.makes)
    else expect(TEXT_CATEGORIES).toContain(verdict.category)
  },
)

const unsureBy = fc.oneof(
  fc.constantFrom("pointer", "roundup", "announcement", "news").map((verdict) => ({ verdict })),
  fc
    .double({ min: 0, max: MIN_P_OUTPUT, maxExcluded: true, noNaN: true })
    .map((pOutput) => ({ pOutput })),
  fc
    .double({ min: 0, max: MIN_P_SUITABLE, maxExcluded: true, noNaN: true })
    .map((pSuitable) => ({ pSuitable })),
)

it.prop([screened, unsureBy])(
  "keeps an unambiguous output under the searched model and drops it once it's unsure",
  ({ screen, searched, versions }, unsure) => {
    const own = Math.max(creditOf(screen, searched), MIN_P_CREDITED)
    const credited = Object.fromEntries([
      [searched.id, own],
      ...versions.map((version) => {
        const credit = creditOf(screen, version)
        return [version.id, credit < MIN_P_CREDITED || own >= credit + SWITCH_MARGIN ? credit : 0]
      }),
    ])
    const sureOutput = {
      ...assured(screen),
      categories: { [searched.makes ?? "coding"]: 1 },
      credited,
    }

    expect(judge(sureOutput, searched, versions)?.model).toBe(searched)
    expect(judge({ ...sureOutput, ...unsure }, searched, versions)).toBeNull()
  },
)

const sure = {
  verdict: "output",
  pOutput: 0.97,
  pSuitable: 0.9,
  categories: { coding: 1 },
  credited: {},
}

it.prop([fc.constantFrom("chat", "agents"), chance, chance])(
  "requires evidence of the winning category in the media even when the model credit is certain",
  (category, evidence, confidence) => {
    const screen = {
      ...sure,
      categories: { [category]: confidence },
      credited: { [astra.id]: 1 },
      pWriting: category === "chat" ? evidence : 1,
      pAutomation: category === "agents" ? evidence : 1,
    }
    const qualifies = Math.min(evidence, confidence) >= MIN_VISIBLE_EVIDENCE
    expect(judge(screen, astra, [])?.category).toBe(qualifies ? category : undefined)
    expect(judge({ ...screen, pWriting: undefined, pAutomation: undefined }, astra, [])).toBeNull()
  },
)

it.prop([fc.double({ min: MIN_P_CREDITED, max: 1, noNaN: true })])(
  "never resolves ambiguous Astra versions by whichever was searched first",
  (probability) => {
    const credited = { [astra.id]: probability, [oldAstra.id]: probability }
    expect(judge({ ...sure, credited }, astra, [oldAstra])).toBeNull()
    expect(judge({ ...sure, credited }, oldAstra, [astra])).toBeNull()
  },
)

it.prop([fc.constantFrom(...MEDIA), fc.constantFrom(...TEXT_CATEGORIES), chance])(
  "never substitutes a weaker category when the winning medium is incompatible",
  (medium, category, score) => {
    const screen = {
      ...sure,
      credited: { [astra.id]: 1 },
      categories: { [medium]: 1, [category]: score },
    }
    expect(judge(screen, astra, [])).toBeNull()
    expect(
      judge(screen, { ...astra, makes: medium === "image" ? "video" : "image" }, []),
    ).toBeNull()
  },
)

// Regression: 034e60b, a Star Wars film clip was filed under MAGI-2 without crediting it.
it("drops a post that doesn't credit the model it was found for", () => {
  const magi = model("magi-2", "MAGI-2", "2026-11-28", { makes: "video" })
  const filmClip = {
    ...sure,
    categories: { video: 1 },
    pOutput: 0.78,
    credited: { "magi-2": 0.02 },
  }
  expect(judge(filmClip, magi, [])).toBeNull()
})

// Regression: 93a14e0, a post only a sibling cleared the cutoff for was dropped.
it("moves a post to the only version it credits, however narrow the lead", () => {
  const onlyOlder = {
    ...sure,
    credited: { [astra.id]: MIN_P_CREDITED - SWITCH_MARGIN / 2, [oldAstra.id]: MIN_P_CREDITED },
  }
  expect(judge(onlyOlder, astra, [oldAstra])?.model.id).toBe("gpt-6-astra")
})

const xId = fc.stringMatching(/^[1-9]\d{4,18}$/)
const xHandle = fc.stringMatching(/^\w{1,15}$/)
const rkey = fc.stringMatching(/^[a-z2-7]{13}$/)
const actor = fc.oneof(
  fc.stringMatching(/^[A-Za-z0-9-]{1,12}\.[A-Za-z]{2,8}$/),
  fc.stringMatching(/^did:plc:[a-z2-7]{24}$/),
)
const padding = fc.constantFrom("", " ", "\n ")

/** Each form someone might paste a post's link in, with the one link it stands for. */
const postForms = fc.oneof(
  fc
    .record({
      id: xId,
      handle: xHandle,
      host: fc.constantFrom("https://x.com", "http://twitter.com", "x.com", "https://www.x.com"),
      tail: fc.constantFrom("", "?s=20", "/photo/1", "/video/1", "#m"),
      bare: fc.boolean(),
      pad: padding,
    })
    .map(({ id, handle, host, tail, bare, pad }) => ({
      input: pad + (bare ? id : `${host}/${handle}/status/${id}${tail}`) + pad,
      link: `https://x.com/i/status/${id}`,
      id,
    })),
  fc
    .record({
      actor,
      rkey,
      host: fc.constantFrom("https://bsky.app", "bsky.app", "https://www.bsky.app"),
      tail: fc.constantFrom("", "?ref=1", "#reply", "/"),
      pad: padding,
    })
    .map(({ actor: author, rkey: key, host, tail, pad }) => ({
      input: `${pad}${host}/profile/${author}/post/${key}${tail}${pad}`,
      link: blueskyLink({ actor: author.toLowerCase(), rkey: key }),
      id: key,
    })),
  fc
    .record({
      item: fc.stringMatching(/^[1-9]\d{0,9}$/),
      host: fc.constantFrom("https://news.ycombinator.com", "news.ycombinator.com"),
      tail: fc.constantFrom("", "#comments", "&p=2"),
      pad: padding,
    })
    .map(({ item, host, tail, pad }) => ({
      input: `${pad}${host}/item?id=${item}${tail}${pad}`,
      link: hnItemUrl(item),
      id: `hn:${item}`,
    })),
)

it.prop([postForms])(
  "reads one link from any form of an X, Bluesky or Hacker News post's link, keyed by the post's id",
  ({ input, link, id }) => {
    expect(toPostLink(input)).toBe(link)
    expect(toPostLink(link)).toBe(link)
    expect(idOf(link)).toBe(id)
  },
)

it.prop([
  fc.oneof(
    postForms.map(({ input }) => input),
    fc.string(),
  ),
])("reads a link it gave back as itself", (input) => {
  const link = toPostLink(input)
  if (link != null) expect(toPostLink(link)).toBe(link)
})

const digits = fc
  .integer({ min: 5, max: 40 })
  .chain((length) => fc.stringMatching(new RegExp(`^\\d{${length}}$`)))

// Regression: a8464c7, a too-long status id was cut to another post's.
it.prop([digits, xHandle])(
  "takes the whole id from an X post's link, never a shorter one naming another post",
  (id, handle) => {
    expect([null, `https://x.com/i/status/${id}`]).toContain(
      toPostLink(`https://x.com/${handle}/status/${id}`),
    )
  },
)

it.prop([xHandle, actor, rkey])(
  "reads no post from a link to a profile, a feed or a Hacker News user",
  (handle, author, key) => {
    for (const link of [
      `https://x.com/${handle}`,
      `https://bsky.app/profile/${author}`,
      `https://bsky.app/profile/${author}/feed/${key}`,
      `https://news.ycombinator.com/user?id=${handle}`,
    ]) {
      expect(toPostLink(link)).toBeNull()
    }
  },
)

// Regression: 07b1d88, the MCP's reads threw on a server without a database.
it("reads nothing kept without a database, and refuses to change anything", async () => {
  useDatabase(null)

  expect(await discoveryStats()).toMatchObject({ kept: 0, shown: 0, seen: 0, runs: [] })
  expect(await listPosts({})).toEqual({ total: 0, posts: [] })
  await expect(setBlocked({ author: "spammer" }, true)).rejects.toThrow("DATABASE_URL isn't set")
})

const intent = fc.record(
  {
    from: fc.constantFrom("user" as const, "agent" as const),
    screen: fc.boolean(),
  },
  { requiredKeys: [] },
)

it.prop([intent])(
  "takes who found the links from from or the older screen, and never guesses",
  (options) => {
    const legacy = options.screen == null ? undefined : options.screen ? "agent" : "user"
    const said = [options.from, legacy].filter((each) => each != null)
    if (said.length === 0 || new Set(said).size > 1) {
      expect(() => submittedBy(options)).toThrow()
    } else {
      expect(submittedBy(options)).toBe(said[0])
    }
  },
)
