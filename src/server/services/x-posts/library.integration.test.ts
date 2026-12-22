import { fc, it } from "@fast-check/vitest"
import { beforeEach, describe, expect, vi } from "vitest"

import { MemoryStore, SourceCache, useSourceCache } from "../cache/cache"
import type { Database } from "../db/client"
import { blocks, posts, seenPosts } from "../db/schema"
import { useTestDatabase } from "../db/test-database"

import { discoveryStats, listPosts, setBlocked, submit } from "./library"
import { XPostsService } from "./index"
import { blueskyView, fetch, network, xStatus } from "./test-network"
import type { Entry } from "./releases"
import { leadTo } from "./sites"
import { releasesOf } from "./test-releases"
import { forgetView } from "./view"

let db: Database

vi.mock("node:https", async () => {
  const { request } = await import("./test-network")
  return { request }
})

const ARTIST = "did:plc:artist"
const X_IDS = ["2059000000000000101", "2059000000000000102", "2059000000000000103"]
const RKEYS = ["3n3kgrlewxc2f", "3n3kgrlewxc2g"]
const HN_IDS = ["49928566", "49928567"]

function png(width: number, height: number) {
  const header = Buffer.alloc(24)
  header.writeUInt32BE(0x89504e47, 0)
  header.writeUInt32BE(width, 16)
  header.writeUInt32BE(height, 20)
  return header
}

const page = (head: string) => ({
  contentType: "text/html; charset=utf-8",
  body: Buffer.from(`<html><head>${head}</head></html>`),
})

/** A Show HN story whose site has a preview image at `/card.png`. */
function showHn(id: string, site = `https://stillwet.art/${id}/`) {
  network.hn.set(id, {
    objectID: id,
    title: "Show HN: A film made with it",
    url: site,
    author: "Alstonite",
    created_at: "2026-11-20T00:00:00Z",
    points: 3,
    num_comments: 0,
  })
  network.sites.set(site, page(`<meta property="og:image" content="${site}card.png">`))
  network.sites.set(`${site}card.png`, { contentType: "image/png", body: png(1200, 630) })
}

async function freshStores() {
  useSourceCache(new SourceCache(new MemoryStore()))
  forgetView()
  ;({ db } = await useTestDatabase())
  network.reset()
  vi.stubGlobal("fetch", fetch)
  for (const id of X_IDS) network.x.set(id, xStatus(id))
  network.handles.set("artist.bsky.social", ARTIST)
  for (const rkey of RKEYS)
    network.bluesky.set(`${ARTIST}/${rkey}`, blueskyView(ARTIST, "artist.bsky.social", rkey))
  for (const id of HN_IDS) showHn(id)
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

function model(id: string, name: string, releaseDate: string, extra: Partial<Entry> = {}) {
  return { id, name, vendor: "openai", releaseDate, makes: null, ...extra }
}

const veo = model("veo-3-1", "Veo 3.1", "2026-10-01", { makes: "video" })
const opus = model("claude-opus-5-5", "Claude Opus 5.5", "2026-10-01", { vendor: "anthropic" })

/** An entry an agent might submit: a post in one of its forms, or something that isn't a post. */
const submitted = fc.oneof(
  fc
    .record({ id: fc.constantFrom(...X_IDS), form: fc.constantFrom("bare", "link", "twitter") })
    .map(({ id, form }) => ({
      input: {
        bare: id,
        link: `https://x.com/maker/status/${id}?s=20`,
        twitter: `twitter.com/i/status/${id}`,
      }[form],
      id: id as string | null,
    })),
  fc
    .record({
      rkey: fc.constantFrom(...RKEYS),
      author: fc.constantFrom("Artist.bsky.social", "artist.bsky.social", ARTIST),
    })
    .map(({ rkey, author }) => ({
      input: `https://bsky.app/profile/${author}/post/${rkey}`,
      id: rkey as string | null,
    })),
  fc.constantFrom(...HN_IDS).map((item) => ({
    input: `news.ycombinator.com/item?id=${item}#comments`,
    id: `hn:${item}` as string | null,
  })),
  fc
    .constantFrom("not a post", "https://x.com/someone", "https://bsky.app/profile/theo.io")
    .map((input) => ({ input, id: null as string | null })),
)

it.prop([fc.array(submitted, { maxLength: 12 })], { numRuns: 15 })(
  "screens each submitted post once, however often and in whatever form, and counts every entry that isn't a post",
  async (entries) => {
    await freshStores()
    const inputs = entries.map((entry) => entry.input)
    const ids = new Set(entries.flatMap((entry) => entry.id ?? []))
    const invalid = entries.filter((entry) => entry.id == null).length

    const first = await submit(inputs, veo.id, releasesOf([veo]), { from: "user" })
    expect(first).toMatchObject({ candidates: ids.size, invalid })
    // A post linked both by handle and by DID is one new post, not one new and one seen.
    expect(first.alreadySeen).toBe(0)
    expect(new Set(first.accepted.map((post) => leadTo(post.url)?.id))).toEqual(ids)

    const again = await submit(inputs, veo.id, releasesOf([veo]), { from: "user" })
    expect(again).toMatchObject({ candidates: 0, alreadySeen: ids.size, invalid, accepted: [] })
  },
)

it("keeps a post's DID link over a handle its author no longer uses, in either order", async () => {
  const rkey = RKEYS[0]
  const byDid = `https://bsky.app/profile/${ARTIST}/post/${rkey}`
  const byOldHandle = `https://bsky.app/profile/old-name.bsky.social/post/${rkey}`

  for (const links of [
    [byDid, byOldHandle],
    [byOldHandle, byDid],
  ]) {
    await freshStores()
    const report = await submit(links, veo.id, releasesOf([veo]), { from: "user" })
    expect(report.accepted.map((post) => leadTo(post.url)?.id)).toEqual([rkey])
  }
})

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
    await setBlocked({ author: "@Artist.bsky.social" }, true)
    expect((await discoveryStats()).blockedAuthors).toEqual(
      expect.arrayContaining(["artist.bsky.social", ARTIST]),
    )
    await setBlocked({ author: "artist.bsky.social" }, false)
    expect((await discoveryStats()).blockedAuthors).not.toContain(ARTIST)

    await setBlocked({ author: "@Artist.bsky.social" }, true)
    network.handles.clear()
    await setBlocked({ author: "artist.bsky.social" }, false)
    expect((await discoveryStats()).blockedAuthors).toEqual([ARTIST])
    await setBlocked({ author: ARTIST }, false)
    expect((await discoveryStats()).blockedAuthors).toEqual([])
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

  it("keeps a submitted post without Jev or the like minimum, even one Jev turned down", async () => {
    const [id] = X_IDS
    await db.insert(seenPosts).values({ id, questions: 5 })

    // No TYPESAFE_API_KEY here, so asking Jev would throw.
    const report = await submit([id], veo.id, releasesOf([veo]), { from: "user" })
    expect(report).toMatchObject({ alreadySeen: 0, screened: 1 })
    expect(report.accepted).toMatchObject([
      {
        url: `https://x.com/maker/status/${id}`,
        model: "veo-3-1",
        category: "video",
        pOutput: 1,
        likes: 2,
      },
    ])

    await expect(submit([id], opus.id, releasesOf([opus]), { from: "user" })).rejects.toThrow(
      "Give a category",
    )
  })

  it("screens an agent's finds with Jev, keeps the user's without, and turns down a call that doesn't say", async () => {
    const [id] = X_IDS
    const before = await db.$count(posts)

    // No TYPESAFE_API_KEY here, so only a call that asks Jev throws for it.
    for (const options of [{ from: "agent" }, { screen: true }] as const) {
      await expect(submit([id], veo.id, releasesOf([veo]), options)).rejects.toThrow(
        "TYPESAFE_API_KEY",
      )
    }
    for (const options of [{}, { from: "user", screen: true }] as const) {
      await expect(submit([id], veo.id, releasesOf([veo]), options)).rejects.toThrow(
        /Say who found|disagree/,
      )
    }
    expect(await db.$count(posts)).toBe(before)

    const legacy = await submit([id], veo.id, releasesOf([veo]), { screen: false })
    expect(legacy.accepted.map((post) => post.url)).toEqual([`https://x.com/maker/status/${id}`])
  })

  it("skips Bluesky bots that repost X", async () => {
    const [mirror, person] = ["3n3kgrlewxc2b", "3n3kgrlewxc2c"]
    network.handles.set("someone.xmirror.bot", "did:plc:mirror")
    network.handles.set("someone.bsky.social", "did:plc:person")
    network.bluesky.set(
      `did:plc:mirror/${mirror}`,
      blueskyView("did:plc:mirror", "someone.xmirror.bot", mirror),
    )
    network.bluesky.set(
      `did:plc:person/${person}`,
      blueskyView("did:plc:person", "someone.bsky.social", person),
    )

    const report = await submit(
      [
        `https://bsky.app/profile/someone.xmirror.bot/post/${mirror}`,
        `https://bsky.app/profile/someone.bsky.social/post/${person}`,
      ],
      veo.id,
      releasesOf([veo]),
      { from: "user" },
    )
    expect(report.accepted.map((post) => post.url)).toEqual([
      `https://bsky.app/profile/did:plc:person/post/${person}`,
    ])
  })

  it("keeps a submitted Show HN story by its points, with its text and the site's preview image, and shows it", async () => {
    const site = "https://tkgally.github.io/500-clocks/"
    network.hn.set("50137820", {
      objectID: "50137820",
      title: "Show HN: 500 clocks in one 6.3 MB HTML file by Opus 5.5",
      url: site,
      author: "tkgally",
      created_at: "2026-10-18T04:04:58Z",
      points: 75,
      num_comments: 32,
      story_text:
        'I&#x27;ve been testing models.<p>Summary: <a href="https:&#x2F;&#x2F;github.com&#x2F;a" rel="nofollow">https:&#x2F;&#x2F;github.com&#x2F;a</a>',
    })
    network.sites.set(
      site,
      page(`<meta charset="utf-8">
        <meta content="/img/card.jpg?a=1&amp;b=2" property="og:image">
        <meta property='og:image:alt' content='A wall of clocks'>
        <meta name="twitter:image" content="http://cdn.dev/other.png">`),
    )
    const cover = "https://tkgally.github.io/img/card.jpg?a=1&b=2"
    network.sites.set(cover, { contentType: "image/png", body: png(1200, 630) })
    const link = "https://news.ycombinator.com/item?id=50137820"

    const report = await submit([link], opus.id, releasesOf([opus]), {
      from: "user",
      category: "coding",
    })
    expect(report.accepted).toEqual([
      expect.objectContaining({ url: link, source: "hn", author: "tkgally", points: 75 }),
    ])
    expect(await db.select().from(posts)).toMatchObject([
      {
        id: "hn:50137820",
        source: "hn",
        authorKey: "hn:tkgally",
        score: 75,
        content: {
          title: "500 clocks in one 6.3 MB HTML file by Opus 5.5",
          text: "I've been testing models.\n\nSummary: https://github.com/a",
          postedAt: "2026-10-18T04:04:58.000Z",
          comments: 32,
          cover: { url: cover, width: 1200, height: 630, alt: "A wall of clocks" },
        },
      },
    ])
    expect(await XPostsService.examples()).toMatchObject({
      groups: [{ label: opus.name, category: "coding", posts: ["hn:50137820"] }],
      posts: [{ id: "hn:50137820" }],
    })

    expect((await listPosts({})).posts).toMatchObject([{ url: link, shown: true }])
    await setBlocked({ author: "hn:tkgally" }, true)
    expect((await listPosts({})).posts).toMatchObject([{ url: link, shown: false, blocked: true }])
    expect(await XPostsService.examples()).toMatchObject({ groups: [], posts: [] })
    await setBlocked({ author: "hn:tkgally" }, false)
    await setBlocked({ post: link }, true)
    expect(await discoveryStats()).toMatchObject({ blockedPosts: ["hn:50137820"], shown: 0 })
  })

  it("skips a Hacker News story whose site has no preview image, even a submitted one", async () => {
    const [id] = HN_IDS
    network.sites.set(`https://stillwet.art/${id}/`, page(`<title>No card</title>`))

    const report = await submit(
      [`https://news.ycombinator.com/item?id=${id}`],
      opus.id,
      releasesOf([opus]),
      {
        from: "user",
        category: "coding",
      },
    )
    expect(report).toMatchObject({ candidates: 1, screened: 0, accepted: [] })
  })

  it("skips a fetish post, even a submitted one", async () => {
    const magi = model("magi-2", "MAGI-2", "2026-11-01", { makes: "video" })
    const [fetish, fine] = X_IDS
    network.x.set(
      fetish,
      xStatus(fetish, { text: "こんばんは、MAGI-2が好評ですね。 #giantess #ジオラマ破壊 #AI" }),
    )

    const report = await submit([fetish, fine], magi.id, releasesOf([magi]), { from: "user" })
    expect(report.accepted.map((post) => post.url)).toEqual([`https://x.com/maker/status/${fine}`])
  })

  it("saves a few of a model's places for its best posts off X, whatever their likes", async () => {
    const stored = { model: opus.id, modelName: opus.name, category: "coding", pOutput: 1 }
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
})

it("shows a video once when a post quotes another kept post for it", async () => {
  await freshStores()
  const [original, quoting] = X_IDS
  const status = xStatus(original)
  network.x.set(original, status)
  network.x.set(quoting, {
    ...xStatus(quoting, { handle: "fan", likes: 90 }),
    media: null,
    quote: status,
  })
  await submit([quoting, original], veo.id, releasesOf([veo]), { from: "user" })

  expect((await XPostsService.examples())?.posts.map((post) => post.id)).toEqual([original])
  const { posts: listed } = await listPosts({})
  expect(listed.filter((post) => post.shown).map((post) => post.url)).toEqual([
    expect.stringContaining(original),
  ])
  expect(await discoveryStats()).toMatchObject({ kept: 2, shown: 1 })
})
