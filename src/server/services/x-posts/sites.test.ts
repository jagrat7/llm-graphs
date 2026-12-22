import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"

import { blueskyLink } from "./bluesky"
import { hnItemUrl } from "./hn-posts"
import { leadTo } from "./sites"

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
