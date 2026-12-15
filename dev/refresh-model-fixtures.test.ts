import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import { selectFixtureSources } from "./refresh-model-fixtures"

const NAMES = ["arena", "artificialAnalysis", "modelsDev", "arcPrize", "terminalBench"]

/** A registry of some of the sources, in any order. */
const registry = fc
  .shuffledSubarray(NAMES, { minLength: 1 })
  .map((names) => names.map((name) => ({ name })))

describe("fixture source selection", () => {
  it.prop([registry])("keeps all sources in registry order when none are requested", (sources) => {
    expect(selectFixtureSources(sources, [])).toEqual(sources)
  })

  it.prop([
    registry.chain((sources) =>
      fc.tuple(
        fc.constant(sources),
        fc.array(fc.constantFrom(...sources.map((source) => source.name)), { minLength: 1 }),
      ),
    ),
  ])(
    "selects each requested source once, in registry order, and fetches nothing else",
    ([sources, requested]) => {
      const selected = selectFixtureSources(sources, requested)
      const places = selected.map((source) => sources.indexOf(source))

      expect(selected.map((source) => source.name).toSorted()).toEqual(
        [...new Set(requested)].toSorted(),
      )
      expect(
        places.every((place, index) => place >= 0 && (index === 0 || place > places[index - 1])),
      ).toBe(true)
    },
  )

  it.prop([registry, fc.array(fc.constantFrom(...NAMES, "missing"))])(
    "rejects unknown sources with the valid registry names",
    (sources, requested) => {
      const unknown = requested.filter((name) => !sources.some((source) => source.name === name))
      fc.pre(unknown.length > 0)

      expect(() => selectFixtureSources(sources, requested)).toThrow(
        `Unknown source ${unknown.join(", ")}; one of ${sources.map((source) => source.name).join(", ")}`,
      )
    },
  )
})
