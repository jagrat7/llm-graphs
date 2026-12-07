import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import { isPickedModels, parsePickedModels } from "#/ui/lib/picked-models"

describe("the picked models cookie", () => {
  const picks = fc.option(fc.array(fc.string()), { nil: null })

  it.prop([picks])("reads back the picks it saved, in order and with any repeats", (saved) => {
    const cookie = encodeURIComponent(JSON.stringify(saved))

    expect(parsePickedModels(decodeURIComponent(cookie))).toEqual(saved)
  })

  it.prop([fc.jsonValue()])("reads a value that is not a list of ids as never picked", (value) => {
    fc.pre(!isPickedModels(value))

    expect(parsePickedModels(JSON.stringify(value))).toBeNull()
  })

  it.prop([fc.option(fc.string(), { nil: undefined })])(
    "reads any cookie as either a list of ids or never picked",
    (cookie) => {
      expect(isPickedModels(parsePickedModels(cookie))).toBe(true)
    },
  )
})
