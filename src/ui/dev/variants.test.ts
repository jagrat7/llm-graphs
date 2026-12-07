import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import { parseVariantParams } from "#/ui/dev/variants"

const setId = fc.stringMatching(/^[a-z][a-z0-9-]{0,8}$/)
const key = fc.stringMatching(/^[a-z][a-z0-9-]{0,8}$/).filter((value) => value !== "none")

describe("parseVariantParams", () => {
  it.prop([
    fc.uniqueArray(fc.tuple(setId, fc.array(key, { maxLength: 4 })), { selector: ([id]) => id }),
  ])("reads back every set's keys from the link it was written to", (sets) => {
    const search = new URLSearchParams([
      ["x", "cost"],
      ...sets.map(([id, keys]): [string, string] => ["variant", `${id}:${keys.join(",")}`]),
    ])

    expect(parseVariantParams(`?${search}`)).toEqual(new Map(sets))
  })

  it.prop([setId, fc.array(key, { maxLength: 3 }), fc.array(key, { maxLength: 3 })])(
    "reads none anywhere in a set's keys as hiding every variant",
    (id, before, after) => {
      const value = [...before, "none", ...after].join(",")

      expect(parseVariantParams(`?variant=${id}:${value}`).get(id)).toEqual([])
    },
  )

  it.prop([fc.string().filter((value) => value.indexOf(":") <= 0)])(
    "skips a value without a set id",
    (value) => {
      expect(parseVariantParams(`?${new URLSearchParams({ variant: value })}`).size).toBe(0)
    },
  )
})
