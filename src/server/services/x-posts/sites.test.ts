import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"

import { blueskyLink } from "./bluesky"
import type { Entry } from "./releases"
import { leadTo, SITES } from "./sites"
import { releasesOf } from "./test-releases"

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
      link: `https://news.ycombinator.com/item?id=${item}`,
      id: `hn:${item}`,
    })),
)

it.prop([postForms])(
  "reads one link from any form of an X, Bluesky or Hacker News post's link, keyed by the post's id",
  ({ input, link, id }) => {
    expect(leadTo(input)).toMatchObject({ url: link, id })
    expect(leadTo(link)).toMatchObject({ url: link, id })
  },
)

it.prop([
  fc.oneof(
    postForms.map(({ input }) => input),
    fc.string(),
  ),
])("reads a link it gave back as itself", (input) => {
  const link = leadTo(input)?.url
  if (link != null) expect(leadTo(link)?.url).toBe(link)
})

const digits = fc
  .integer({ min: 5, max: 40 })
  .chain((length) => fc.stringMatching(new RegExp(`^\\d{${length}}$`)))

// Regression: a8464c7, a too-long status id was cut to another post's.
it.prop([digits, xHandle])(
  "takes the whole id from an X post's link, never a shorter one naming another post",
  (id, handle) => {
    expect([null, `https://x.com/i/status/${id}`]).toContain(
      leadTo(`https://x.com/${handle}/status/${id}`)?.url ?? null,
    )
  },
)

it.prop([xHandle, actor, rkey])(
  "reads no post from a link to a profile, a feed or a Hacker News user, or to a post's address on another site",
  (handle, author, key) => {
    for (const link of [
      `https://x.com/${handle}`,
      `https://bsky.app/profile/${author}`,
      `https://bsky.app/profile/${author}/feed/${key}`,
      `https://news.ycombinator.com/user?id=${handle}`,
      `https://evil.dev/${handle}/status/2107552426148745491`,
      `https://evil.dev/profile/${author}/post/${key}`,
      "https://evil.dev/item?id=49928566",
      "https://news.ycombinator.com/item?id=49928566x",
      "https://news.ycombinator.com/item?id=49928566/",
    ]) {
      expect(leadTo(link)).toBeNull()
    }
  },
)

const releaseNamed = (name: string, makes: Entry["makes"] = null) =>
  releasesOf([{ id: "m", name, vendor: null, releaseDate: null, makes }]).all[0]

const MEDIA = ["image", "video", "text-to-speech", "speech-to-speech", "speech-to-text"] as const
const DAY = 24 * 60 * 60 * 1000

it.prop([
  fc.constantFrom("Muse Video 2", "Opus 5.6"),
  fc.constantFrom(null, ...MEDIA),
  fc.integer({ min: 20_000, max: 21_000 }),
])(
  "asks X both loosely and by exact name, exactly first for a model that makes media, in words for what it makes that change daily for a writing model",
  (name, makes, day) => {
    const release = releaseNamed(name, makes)
    const today = SITES.x.queries(release, day * DAY)
    expect(today.map((query) => query.startsWith(`"${name}" `))).toEqual(
      makes ? [true, false] : [false, true],
    )
    if (makes) {
      const writing = [0, 1].flatMap((offset) =>
        SITES.x.queries(releaseNamed(name), (day + offset) * DAY),
      )
      for (const query of today) expect(writing).not.toContain(query)
    } else expect(today).not.toEqual(SITES.x.queries(release, (day + 1) * DAY))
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

it.prop([
  fc.constantFrom("GPT", "Muse", "Kimi", "Gemini", "Claude"),
  fc.constantFrom("6.3", "K3.2", "4", "5.6"),
  fc.constantFrom("Astra", "Flash", "Opus"),
  fc.constantFrom(" ", "-"),
  fc.boolean(),
])(
  "finds Bluesky posts that say a name's words in another order, and leaves its first word out only when a word and a point version are left",
  (family, version, word, joint, versionLast) => {
    const rest = versionLast ? [word, version] : [version, word]
    const queries = SITES.bluesky.queries(releaseNamed([family, ...rest].join(joint)), 0)
    const found = (post: string) => queries.some((query) => answers(query, post))
    expect(found(`${word} ${version} by ${family}`)).toBe(true)
    if (family !== "Claude") expect(found(`${word} ${version}`)).toBe(version.includes("."))
    expect(found(`${family} ${version}`)).toBe(false)
    expect(found(`${family} ${word}`)).toBe(false)
  },
)
