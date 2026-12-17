import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"

import { KEEP_PER_AUTHOR, KEEP_PER_MODEL } from "#/packages/contracts"

import { entryMatcher, nameId } from "../model-aggregator/match-key"
import { fileUnderEntries, settleUnlisted } from "./unlisted"
import type { UnlistedModel, XPostsPayload } from "./x-posts"

const BOARD_WORDS = ["Muse", "Veo", "Kling", "Seedance", "Sora", "Wan", "Hailuo", "Ray"]
const NEW_WORDS = ["Quill", "Lumen", "Tide", "Ember"]

const version = fc.tuple(fc.integer({ min: 1, max: 9 }), fc.integer({ min: 0, max: 9 }))
/** Board models: one name word and a version each, no two alike. */
const boards = fc.uniqueArray(fc.tuple(fc.constantFrom(...BOARD_WORDS), version), {
  minLength: 1,
  maxLength: 6,
  selector: ([word, [major, minor]]) => `${word} ${major}.${minor}`,
})

/** How someone might spell a board's model when registering it before the board lists it. */
const respelling = fc.record({
  upper: fc.boolean(),
  separator: fc.constantFrom(" ", "-", "_"),
  dot: fc.constantFrom(".", "-", " "),
})

const registered = fc.oneof(
  fc.record({ board: fc.nat(), respelling }),
  fc.record({ fresh: fc.constantFrom(...NEW_WORDS), version }),
)

const AUTHORS = ["ada", "bo", "cy", "di", "ed", "fay", "gus"]

/** A group's posts: ids unique across the payload, scores unique so "most liked" is one order. */
const group = fc.record({
  /** Which model it's filed under: a board's, or a registered one's. */
  registered: fc.boolean(),
  index: fc.nat(),
  category: fc.constantFrom("video" as const, "image" as const),
  posts: fc.array(fc.record({ author: fc.constantFrom(...AUTHORS), hn: fc.boolean() }), {
    minLength: 1,
    maxLength: 20,
  }),
})

type Post =
  | { source: "hn"; id: string; url: string; author: string; points: number }
  | { source: "x"; id: string; url: string; likes: number }

const authorOf = (post: Post) =>
  post.source === "hn" ? `hn:${post.author}` : (post.url.split("/")[3] ?? "")

it.prop([boards, fc.array(registered, { maxLength: 6 }), fc.array(group, { maxLength: 12 })])(
  "files each registered model's posts under the board's model that matches it, shows every model once, and keeps a joined group's most liked posts",
  (boardNames, registrations, groupSpecs) => {
    const entries = boardNames.map(([word, [major, minor]]) => {
      const name = `${word} ${major}.${minor}`
      return { id: nameId(name), name }
    })
    const unlisted: Array<UnlistedModel & { stands: string | null }> = registrations.map((spec) => {
      if ("fresh" in spec) {
        const name = `${spec.fresh} ${spec.version[0]}.${spec.version[1]}`
        return {
          id: nameId(name),
          name,
          vendor: null,
          makes: "video",
          releaseDate: null,
          stands: null,
        }
      }
      const entry = entries[spec.board % entries.length]
      const [word, [major, minor]] = boardNames[spec.board % entries.length]
      const { upper, separator, dot } = spec.respelling
      const spelled = `${upper ? word.toUpperCase() : word}${separator}${major}${dot}${minor}`
      return {
        id: nameId(spelled),
        name: spelled,
        vendor: null,
        makes: "video",
        releaseDate: null,
        stands: entry.id,
      }
    })

    const { open, aliases, resolve } = settleUnlisted(entries, unlisted)

    for (const model of unlisted) {
      if (model.stands) expect(aliases.get(model.id)).toBe(model.stands)
      else expect(open.map((each) => each.id)).toContain(model.id)
    }
    const entryIds = new Set(entries.map((entry) => entry.id))
    expect(open.every((model) => !entryIds.has(model.id))).toBe(true)

    let next = 0
    const posts: Array<Post> = []
    const groups: XPostsPayload["groups"] = groupSpecs.map((spec) => {
      const pool = spec.registered && unlisted.length > 0 ? unlisted : entries
      const model = pool[spec.index % pool.length]
      const ids = spec.posts.map(({ author, hn }) => {
        next += 1
        const id = String(next)
        posts.push(
          hn
            ? { source: "hn", id, url: `https://${author}.dev/${id}`, author, points: next }
            : { source: "x", id, url: `https://x.com/${author}/status/${id}`, likes: next },
        )
        return id
      })
      return { label: model.name, category: spec.category, models: [model.id], posts: ids }
    })
    const byId = new Map(posts.map((post) => [post.id, post]))
    const author = (id: string) => authorOf(byId.get(id)!)
    const names = new Map(entries.map((entry) => [entry.id, entry.name]))

    const filed = fileUnderEntries({ groups, posts }, resolve, names)

    const shownIds = new Set([...entryIds, ...open.map((model) => model.id)])
    const keys = filed.map((each) => `${each.category}:${each.models.join(" ")}`)
    expect(new Set(keys).size).toBe(keys.length)
    for (const each of filed) {
      expect(each.models.every((id) => shownIds.has(id))).toBe(true)
      const sources = groups.filter(
        (input) =>
          input.category === each.category &&
          input.models.map(resolve).join(" ") === each.models.join(" "),
      )
      const offered = new Set(sources.flatMap((input) => input.posts))
      expect(each.posts.every((id) => offered.has(id))).toBe(true)
      if (sources.length === 1) {
        expect(each.posts).toEqual(sources[0].posts)
        continue
      }
      // A joined group is capped as one: per model and per author, and nothing that fits is cut.
      expect(each.posts.length).toBeLessThanOrEqual(KEEP_PER_MODEL)
      const perAuthor = new Map<string, Array<string>>()
      for (const id of each.posts)
        perAuthor.set(author(id), [...(perAuthor.get(author(id)) ?? []), id])
      for (const kept of perAuthor.values())
        expect(kept.length).toBeLessThanOrEqual(KEEP_PER_AUTHOR)
      const kept = new Set(each.posts)
      for (const id of offered) {
        if (kept.has(id)) continue
        const full = each.posts.length === KEEP_PER_MODEL
        expect(full || perAuthor.get(author(id))?.length === KEEP_PER_AUTHOR).toBe(true)
      }
    }
    // A model a board lists is never also shown under the id it was registered with.
    for (const [from, to] of aliases) {
      if (from !== to) expect(filed.some((each) => each.models.includes(from))).toBe(false)
    }
  },
)

const day = fc.date({
  min: new Date("2024-01-01T00:00:00Z"),
  max: new Date("2027-12-31T00:00:00Z"),
  noInvalidDate: true,
})
const stamp = (date: Date) => date.toISOString().slice(0, 10).replaceAll("-", "")

it.prop([fc.constantFrom(...BOARD_WORDS), version, day, day])(
  "keeps two builds with different dates apart, while a dated build still meets its undated name, alone",
  (word, [major, minor], first, second) => {
    const name = `${word} ${major}.${minor}`
    const dated = (date: Date) => ({
      id: nameId(`${name} ${stamp(date)}`),
      name: `${name} ${stamp(date)}`,
    })
    const match = (
      entries: Array<{ id: string; name: string }>,
      outside: { id: string; name: string },
    ) => entryMatcher(entries, { distinctDates: true })(outside)?.id ?? null

    const undated = { id: nameId(name), name }
    expect(match([undated], dated(first))).toBe(undated.id)
    expect(match([dated(first)], undated)).toBe(dated(first).id)
    expect(match([dated(first)], dated(second))).toBe(
      stamp(first) === stamp(second) ? dated(first).id : null,
    )

    // A board that lists only the undated name takes a lone build, but two builds with different
    // dates each stay open under their own id, as the aggregator leaves such a group unpaired.
    const registration = (date: Date) => ({
      ...dated(date),
      vendor: null,
      makes: "video" as const,
      releaseDate: null,
    })
    const builds = [
      ...new Map([first, second].map((date) => [stamp(date), registration(date)])).values(),
    ]
    const { open, resolve } = settleUnlisted([undated], builds)
    if (builds.length === 1) {
      expect(open).toEqual([])
      expect(resolve(builds[0].id)).toBe(undated.id)
    } else {
      expect(open.map((build) => build.id)).toEqual(builds.map((build) => build.id))
      for (const build of builds) expect(resolve(build.id)).toBe(build.id)
    }
  },
)

it.prop([day, day])(
  "hands two spellings of one dated build to the board entry that matches each, and keeps builds with different dates open",
  (first, second) => {
    // The entry's id matches one spelling and its name the other.
    const entry = { id: "solar-pro2", name: "Solar Pro 2" }
    const build = (name: string) => ({
      id: nameId(name),
      name,
      vendor: null,
      makes: null,
      releaseDate: null,
    })
    const builds = [build(`Solar Pro2 ${stamp(first)}`), build(`Solar Pro 2 ${stamp(second)}`)]

    const { open, resolve } = settleUnlisted([entry], builds)

    if (stamp(first) === stamp(second)) {
      expect(open).toEqual([])
      for (const each of builds) expect(resolve(each.id)).toBe(entry.id)
    } else {
      expect(open).toEqual(builds)
    }
  },
)
