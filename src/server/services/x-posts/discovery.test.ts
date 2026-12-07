import { fc, it } from "@fast-check/vitest"
import { beforeEach, describe, expect, vi } from "vitest"

import { MemoryStore, SourceCache } from "../cache/cache"
import { useDatabase, type Database } from "../db/client"
import { blocks, posts, seenPosts } from "../db/schema"
import { useTestDatabase } from "../db/test-database"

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
  submit,
  toPostLink,
  type DiscoveryModel,
} from "./discovery"
import { blueskyLink } from "./bluesky"
import { hnItemUrl } from "./hn-posts"
import { XPostsService } from "./index"
import { forgetView } from "./view"

let cache = new SourceCache(new MemoryStore())
let db: Database

vi.mock("../cache/cache", async (original) => ({
  ...(await original<typeof import("../cache/cache")>()),
  sharedSourceCache: () => cache,
}))

async function freshStores() {
  cache = new SourceCache(new MemoryStore())
  forgetView()
  ;({ db } = await useTestDatabase())
}

/** A kept X post's row, loaded, as discovery stores it. */
function xRow(url: string, extra: Partial<typeof posts.$inferInsert> = {}) {
  const id = url.split("/").at(-1) ?? url
  return {
    id,
    source: "x",
    url,
    authorKey: /x\.com\/([^/]+)/.exec(url)?.[1]?.toLowerCase() ?? "i",
    model: "veo-3-1",
    modelName: "Veo 3.1",
    category: "video",
    alt: "",
    pOutput: 0.9,
    score: 10,
    foundAt: "2026-11-30T00:00:00.000Z",
    content: { source: "x", id, url },
    ...extra,
  }
}

vi.mock("./x-posts", async (original) => ({
  ...(await original<typeof import("./x-posts")>()),
  loadLinkedPost: async (url: string) => ({
    source: url.startsWith("https://bsky.app/") ? "bluesky" : "x",
    id: url.split("/").at(-1),
    url,
    author: {
      name: "Someone",
      handle: /profile\/([^/]+)/.exec(url)?.[1] ?? "someone",
      avatarUrl: "",
    },
    text: url.endsWith("/2059000000000000005")
      ? "こんばんは、MAGI-2が好評ですね。 #giantess #ジオラマ破壊 #AI"
      : "",
    postedAt: "2026-11-20T00:00:00.000Z",
    likes: 2,
    media: [
      {
        kind: "video",
        previewUrl: "",
        width: 1280,
        height: 720,
        alt: null,
        videoUrl: null,
        durationMs: null,
      },
    ],
  }),
}))

vi.mock("./hn-posts", async (original) => ({
  ...(await original<typeof import("./hn-posts")>()),
  loadHnPost: async (url: string) => ({
    source: "hn",
    id: `hn:${url.split("=")[1]}`,
    url,
    site: "https://stillwet.art/",
    title: "Giving Opus 5.5 a simulated paint canvas",
    text: "",
    author: "Alstonite",
    postedAt: "2026-11-20T00:00:00.000Z",
    points: 3,
    comments: 0,
    // Like 50137820, "500 clocks": a story whose site has no preview image.
    cover: url.endsWith("=50137820")
      ? null
      : { url: "https://stillwet.art/card.jpg", width: 1200, height: 630, alt: null },
  }),
}))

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
  pOutput: Math.max(screen.pOutput, 0.7),
  pSuitable: Math.max(screen.pSuitable, 0.5),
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
    expect(credit(verdict.model)).toBeGreaterThanOrEqual(0.1)
    if (verdict.model === searched) {
      for (const version of versions) expect(credit(version)).toBeLessThan(credit(searched) + 0.1)
    } else {
      expect(versions.every((version) => credit(version) <= credit(verdict.model))).toBe(true)
      expect(credit(verdict.model) >= credit(searched) + 0.1 || credit(searched) < 0.1).toBe(true)
    }

    if (verdict.model.makes) expect(verdict.category).toBe(verdict.model.makes)
    else {
      const scores = screen.categories
      expect(TEXT_CATEGORIES).toContain(verdict.category)
      for (const category of TEXT_CATEGORIES) {
        expect(scores[verdict.category]).toBeGreaterThanOrEqual(scores[category] ?? 0)
      }
    }
  },
)

const unsureBy = fc.oneof(
  fc.constantFrom("pointer", "roundup", "announcement", "news").map((verdict) => ({ verdict })),
  fc.double({ min: 0, max: 0.7, maxExcluded: true, noNaN: true }).map((pOutput) => ({ pOutput })),
  fc
    .double({ min: 0, max: 0.5, maxExcluded: true, noNaN: true })
    .map((pSuitable) => ({ pSuitable })),
)

it.prop([screened, unsureBy])(
  "keeps a sure output under the searched model when it credits it and no version clearly more, and drops it once it's unsure",
  ({ screen, searched, versions }, unsure) => {
    const own = Math.max(creditOf(screen, searched), 0.1)
    const credited = Object.fromEntries([
      [searched.id, own],
      ...versions.map((version) => {
        const credit = creditOf(screen, version)
        return [version.id, credit < own + 0.1 ? credit : own]
      }),
    ])
    const sureOutput = {
      ...assured(screen),
      categories: { coding: 0, ...screen.categories },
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
  categories: { image: 0.6, coding: 0.3, agents: 0.1 },
  credited: {},
}

it("drops a post that doesn't credit the model it was found for", () => {
  const magi = model("magi-2", "MAGI-2", "2026-11-28", { makes: "video" })
  const filmClip = { ...sure, pOutput: 0.78, credited: { "magi-2": 0.02 } }
  expect(judge(filmClip, magi, [])).toBeNull()
})

it("moves a post to the only version it credits, however narrow the lead", () => {
  const onlyOlder = { ...sure, credited: { "gpt-6-2-astra": 0.05, "gpt-6-astra": 0.12 } }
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

const SUBMITTED_X = ["2059000000000000101", "2059000000000000102", "2059000000000000103"]
const SUBMITTED_BLUESKY = ["3n3kgrlewxc2f", "3n3kgrlewxc2g"]
const SUBMITTED_HN = ["49928566", "49928567"]

/** An entry an agent might submit: a post in one of its forms, or something that isn't a post. */
const submitted = fc.oneof(
  fc
    .record({
      id: fc.constantFrom(...SUBMITTED_X),
      form: fc.constantFrom("bare", "link", "twitter"),
    })
    .map(({ id, form }) => ({
      input: {
        bare: id,
        link: `https://x.com/maker/status/${id}?s=20`,
        twitter: `twitter.com/i/status/${id}`,
      }[form],
      link: `https://x.com/i/status/${id}`,
    })),
  fc
    .record({
      key: fc.constantFrom(...SUBMITTED_BLUESKY),
      author: fc.constantFrom("Artist.bsky.social", "artist.bsky.social"),
    })
    .map(({ key, author }) => ({
      input: `https://bsky.app/profile/${author}/post/${key}`,
      link: `https://bsky.app/profile/artist.bsky.social/post/${key}`,
    })),
  fc.constantFrom(...SUBMITTED_HN).map((item) => ({
    input: `news.ycombinator.com/item?id=${item}#comments`,
    link: hnItemUrl(item),
  })),
  fc
    .constantFrom("not a post", "https://x.com/someone", "https://bsky.app/profile/theo.io")
    .map((input) => ({ input, link: null })),
)

it.prop([fc.array(submitted, { maxLength: 12 })], { numRuns: 15 })(
  "screens each submitted post once, however often and in whatever form, and counts every entry that isn't a post",
  async (entries) => {
    await freshStores()
    const veo = model("veo-3-1", "Veo 3.1", "2026-10-01", { makes: "video" })
    const inputs = entries.map((entry) => entry.input)
    const links = new Set(entries.flatMap((entry) => entry.link ?? []))
    const invalid = entries.filter((entry) => entry.link == null).length

    const first = await submit(inputs, veo.id, [veo], { checked: true })
    expect(first).toMatchObject({ candidates: links.size, alreadySeen: 0, invalid })
    expect(new Set(first.accepted.map((post) => post.url))).toEqual(links)

    const again = await submit(inputs, veo.id, [veo], { checked: true })
    expect(again).toMatchObject({ candidates: 0, alreadySeen: links.size, invalid, accepted: [] })
  },
  30_000,
)

describe("with the examples database", () => {
  beforeEach(freshStores)

  it("blocks and unblocks posts and authors", async () => {
    await setBlocked({ post: "https://x.com/someone/status/2059000000000000001" }, true)
    await setBlocked({ author: "@Spammer" }, true)
    expect(await discoveryStats()).toMatchObject({
      blockedPosts: ["2059000000000000001"],
      blockedAuthors: ["spammer"],
    })

    await setBlocked({ author: "spammer" }, false)
    expect((await discoveryStats()).blockedAuthors).toEqual([])
    await setBlocked({ post: "https://bsky.app/profile/theo.io/post/3n3kgrlewxc2a" }, true)
    expect((await discoveryStats()).blockedPosts).toContain("3n3kgrlewxc2a")
    await expect(setBlocked({ post: "not a post" }, true)).rejects.toThrow("Not a post id or link")
  })

  it("blocks a Bluesky handle's DID with it, since kept Bluesky posts link by DID", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ did: "did:plc:artist" }))
    try {
      await setBlocked({ author: "@Artist.bsky.social" }, true)
      expect((await discoveryStats()).blockedAuthors).toEqual(
        expect.arrayContaining(["artist.bsky.social", "did:plc:artist"]),
      )
      await setBlocked({ author: "artist.bsky.social" }, false)
      expect((await discoveryStats()).blockedAuthors).not.toContain("did:plc:artist")

      await setBlocked({ author: "@Artist.bsky.social" }, true)
      vi.stubGlobal("fetch", async () => new Response("", { status: 400 }))
      await setBlocked({ author: "artist.bsky.social" }, false)
      expect((await discoveryStats()).blockedAuthors).toEqual(["did:plc:artist"])
      await setBlocked({ author: "did:plc:artist" }, false)
      expect((await discoveryStats()).blockedAuthors).toEqual([])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("keeps a post filed under a category it doesn't know, and the blocklists, through a write", async () => {
    const known = xRow("https://x.com/someone/status/2059000000000000002")
    // A newer build filed this under a category this one doesn't know.
    const newer = xRow("https://x.com/someone/status/2059000000000000003", { category: "music" })
    await db.insert(posts).values([known, newer])
    await db.insert(blocks).values({ kind: "author", key: "kept" })

    await setBlocked({ author: "another" }, true)

    expect(await discoveryStats()).toMatchObject({ kept: 1, blockedAuthors: ["kept", "another"] })
    const stored = await db.select({ url: posts.url }).from(posts).orderBy(posts.url)
    expect(stored.map((post) => post.url)).toEqual([known.url, newer.url])
  })

  it("keeps a post an agent checked without Jev or the like minimum, even one Jev turned down", async () => {
    const id = "2059000000000000004"
    const veo = model("veo-3-1", "Veo 3.1", "2026-10-01", { makes: "video" })
    await db.insert(seenPosts).values({ id, filters: 5 })

    // No TYPESAFE_API_KEY here, so asking Jev would throw.
    const report = await submit([id], veo.id, [veo], { checked: true })
    expect(report).toMatchObject({ alreadySeen: 0, screened: 1 })
    expect(report.accepted).toMatchObject([{ model: "veo-3-1", category: "video", pOutput: 1 }])

    await expect(submit([id], astra.id, [astra], { checked: true })).rejects.toThrow(
      "Give a category",
    )
  })

  it("skips Bluesky bots that repost X", async () => {
    const veo = model("veo-3-1", "Veo 3.1", "2026-10-01", { makes: "video" })
    const mirror = "https://bsky.app/profile/someone.xmirror.bot/post/3n3kgrlewxc2b"
    const person = "https://bsky.app/profile/someone.bsky.social/post/3n3kgrlewxc2c"

    const report = await submit([mirror, person], veo.id, [veo], { checked: true })
    expect(report.accepted.map((post) => post.url)).toEqual([person])
  })

  it("keeps a checked Hacker News story by its points, with its content, and shows it", async () => {
    const link = "https://news.ycombinator.com/item?id=49928566"

    const report = await submit([link], astra.id, [astra], { checked: true, category: "coding" })
    expect(report.accepted).toEqual([
      expect.objectContaining({ url: link, source: "hn", author: "Alstonite", points: 3 }),
    ])
    expect(await db.select().from(posts)).toMatchObject([
      {
        id: "hn:49928566",
        source: "hn",
        authorKey: "hn:alstonite",
        score: 3,
        content: { id: "hn:49928566", title: "Giving Opus 5.5 a simulated paint canvas" },
      },
    ])
    expect(await XPostsService.examples()).toMatchObject({
      groups: [{ label: astra.name, category: "coding", posts: ["hn:49928566"] }],
      posts: [{ id: "hn:49928566" }],
    })

    expect((await listPosts({})).posts).toMatchObject([{ url: link, shown: true }])
    await setBlocked({ author: "hn:alstonite" }, true)
    expect((await listPosts({})).posts).toMatchObject([{ url: link, shown: false, blocked: true }])
    expect(await XPostsService.examples()).toMatchObject({ groups: [], posts: [] })
    await setBlocked({ author: "hn:alstonite" }, false)
    await setBlocked({ post: link }, true)
    expect(await discoveryStats()).toMatchObject({ blockedPosts: ["hn:49928566"], shown: 0 })
  })

  it("skips a Hacker News story whose site has no preview image, checked or not", async () => {
    const report = await submit(
      ["https://news.ycombinator.com/item?id=50137820"],
      astra.id,
      [astra],
      {
        checked: true,
        category: "coding",
      },
    )
    expect(report).toMatchObject({ candidates: 1, screened: 0, accepted: [] })
  })

  it("skips a fetish post, even one an agent checked", async () => {
    const magi = model("magi-2", "MAGI-2", "2026-11-01", { makes: "video" })
    const fetish = "https://x.com/i/status/2059000000000000005"
    const fine = "https://x.com/i/status/2059000000000000006"

    const report = await submit([fetish, fine], magi.id, [magi], { checked: true })
    expect(report.accepted.map((post) => post.url)).toEqual([fine])
  })

  it("saves a few of a model's places for its best posts off X, whatever their likes", async () => {
    const stored = { model: astra.id, modelName: astra.name, category: "coding", pOutput: 1 }
    const xPosts = Array.from({ length: 30 }, (_, index) =>
      xRow(`https://x.com/maker${index}/status/20590000000000${String(index).padStart(5, "0")}`, {
        ...stored,
        score: 1_000 - index,
      }),
    )
    const offX = [
      {
        id: "hn:50681407",
        url: "https://news.ycombinator.com/item?id=50681407",
        source: "hn",
        authorKey: "hn:a",
        score: 32,
      },
      {
        id: "hn:50681408",
        url: "https://news.ycombinator.com/item?id=50681408",
        source: "hn",
        authorKey: "hn:b",
        score: 12,
      },
      {
        id: "3n3kgrlewxc2d",
        url: "https://bsky.app/profile/c.bsky.social/post/3n3kgrlewxc2d",
        source: "bluesky",
        authorKey: "c.bsky.social",
        score: 20,
      },
      {
        id: "3n3kgrlewxc2e",
        url: "https://bsky.app/profile/d.bsky.social/post/3n3kgrlewxc2e",
        source: "bluesky",
        authorKey: "d.bsky.social",
        score: 6,
      },
    ].map((post) => ({ ...xRow(post.url, stored), ...post }))
    await db.insert(posts).values([...xPosts, ...offX])

    const shown = (await listPosts({ limit: 100 })).posts.filter((post) => post.shown)
    expect(shown).toHaveLength(24)
    expect(
      shown.filter((post) => !post.url.startsWith("https://x.com/")).map((post) => post.url),
    ).toEqual([offX[0].url, offX[2].url, offX[1].url])
    expect(shown.filter((post) => post.url.startsWith("https://x.com/"))).toEqual(
      xPosts.slice(0, 21).map((post) => expect.objectContaining({ url: post.url })),
    )
  })

  it("reads nothing kept without a database, and refuses to change anything", async () => {
    useDatabase(null)

    expect(await discoveryStats()).toMatchObject({ kept: 0, shown: 0, seen: 0, runs: [] })
    expect(await listPosts({})).toEqual({ total: 0, posts: [] })
    await expect(setBlocked({ author: "spammer" }, true)).rejects.toThrow("DATABASE_URL isn't set")
  })
})
