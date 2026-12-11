import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import type { ModelsDevModel } from "../../providers/models-dev/models-dev.types"
import { BlueskyMentions, hackerNewsCount, pointReleases, searchedModels } from "./mentions"

const count = fc.integer({ min: 0, max: 1_000_000 })

const model = fc.record({
  id: fc.stringMatching(/^[a-z]{1,6}\/[a-z0-9-]{1,10}$/),
  name: fc.stringMatching(/^[A-Za-z]{1,8}[ -][0-9]{1,2}(\.[0-9])?( \([a-z]{1,5}\))?$/),
  release_date: fc.constantFrom("2025-01-01", "2026-06-01", "2026-11-30", null),
  family: fc.constant(null),
}) satisfies fc.Arbitrary<ModelsDevModel>

describe("hackerNewsCount", () => {
  it.prop([count, fc.array(count, { maxLength: 6 })])(
    "never goes below 0, however many releases are subtracted",
    (hits, releases) => {
      expect(hackerNewsCount(hits, releases)).toBeGreaterThanOrEqual(0)
    },
  )

  it.prop([count])("is the hits themselves with no point releases", (hits) => {
    expect(hackerNewsCount(hits, [])).toBe(hits)
  })

  it.prop([count, count])("takes each release's hits off", (own, release) => {
    expect(hackerNewsCount(own + release, [release])).toBe(own)
  })
})

describe("pointReleases", () => {
  it.prop([fc.stringMatching(/^[a-z]{2,8} [0-9]{1,2}$/), fc.integer({ min: 0, max: 99 })])(
    "finds the minor versions that extend a phrase after a dot, once each",
    (phrase, minor) => {
      const named = `${phrase.toUpperCase()}.${minor}`
      expect(pointReleases(phrase, [named, named, `${phrase}x`, "Other 1"])).toEqual([
        `${phrase}.${minor}`,
      ])
    },
  )
})

describe("searchedModels", () => {
  it.prop([fc.array(model, { maxLength: 40 })])(
    "keeps recent, specific models once per phrase, newest first",
    (models) => {
      const searched = searchedModels(models, "2026-01-01")
      const phrases = searched.map(({ phrase }) => phrase.toLowerCase().replaceAll("-", " "))

      expect(new Set(phrases).size).toBe(phrases.length)
      for (const { model: found, phrase } of searched) {
        expect((found.release_date ?? "") >= "2026-01-01").toBe(true)
        expect(phrase).toMatch(/\d/)
        expect(phrase).toMatch(/[\s-]/)
      }
      const dates = searched.map(({ model: found }) => found.release_date ?? "")
      expect(dates).toEqual(dates.toSorted().toReversed())
    },
  )

  it.prop([fc.integer({ min: 301, max: 450 })])(
    "never searches for more than 300 models, however many the catalog has",
    (total) => {
      const models = Array.from({ length: total }, (_, index) => ({
        id: `lab/m-${index}`,
        name: `Model ${index}-x`,
        release_date: "2026-11-30",
        family: null,
      }))
      expect(searchedModels(models, "2026-01-01")).toHaveLength(300)
    },
  )
})

describe("a site's mentions board", () => {
  it.prop([
    fc.array(
      fc.record({
        id: fc.stringMatching(/^[a-z]{1,5}\/[a-z0-9]{1,6}$/),
        name: fc.string({ minLength: 1, maxLength: 12 }),
        count: fc.integer({ min: 1, max: 100_000 }),
      }),
      { maxLength: 30 },
    ),
  ])("ranks by count, highest first, with no negative value", (rows) => {
    const [board] = new BlueskyMentions().boards({
      from: "2026-12-03",
      to: "2026-12-09",
      rows,
      dropped: [],
    })

    const values = board.rows.map((row) => row.value)
    expect(values).toEqual(values.toSorted((a, b) => b - a))
    expect(values.every((value) => value > 0)).toBe(true)
    expect(board.rows.map((row) => row.maker)).toEqual(
      board.rows.map((row) => row.id.split("/")[0]),
    )
    expect(board).toMatchObject({
      source: "bluesky",
      kind: "mentions",
      unit: "posts",
      cadence: null,
      category: null,
      days: [],
    })
  })
})
