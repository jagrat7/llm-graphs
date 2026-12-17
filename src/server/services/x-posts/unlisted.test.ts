import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"

import { KEEP_PER_MODEL } from "#/packages/contracts"

import { nameId } from "../model-aggregator/match-key"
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

/** A group's posts: ids unique across the payload, scores unique so "most liked" is one order. */
const group = fc.record({
  /** Which model it's filed under: a board's, or a registered one's. */
  registered: fc.boolean(),
  index: fc.nat(),
  category: fc.constantFrom("video" as const, "image" as const),
  posts: fc.integer({ min: 1, max: 20 }),
})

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
    const posts: Array<{ source: "hn"; id: string; points: number }> = []
    const groups: XPostsPayload["groups"] = groupSpecs.map((spec) => {
      const pool = spec.registered && unlisted.length > 0 ? unlisted : entries
      const model = pool[spec.index % pool.length]
      const ids = Array.from({ length: spec.posts }, () => {
        next += 1
        const id = String(next)
        posts.push({ source: "hn", id, points: next })
        return id
      })
      return { label: model.name, category: spec.category, models: [model.id], posts: ids }
    })
    const score = new Map(posts.map((post) => [post.id, Number(post.id)]))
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
      expect(each.posts).toHaveLength(Math.min(offered.size, KEEP_PER_MODEL))
      const kept = new Set(each.posts)
      const lowestKept = Math.min(...each.posts.map((id) => score.get(id) ?? 0))
      for (const id of offered) {
        if (!kept.has(id)) expect(score.get(id) ?? 0).toBeLessThan(lowestKept)
      }
    }
    // A model a board lists is never also shown under the id it was registered with.
    for (const [from, to] of aliases) {
      if (from !== to) expect(filed.some((each) => each.models.includes(from))).toBe(false)
    }
  },
)
