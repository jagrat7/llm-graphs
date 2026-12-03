import { describe, expect, it } from "vitest"

import { ageRange, shortAge, sourceAges } from "./data-age"

const MINUTE = 60_000
const HOUR = 60 * MINUTE

describe("shortAge", () => {
  it("steps from now through minutes and hours to days", () => {
    expect(shortAge(30_000)).toBe("now")
    expect(shortAge(14 * MINUTE)).toBe("14m")
    expect(shortAge(9 * HOUR + 59 * MINUTE)).toBe("9h")
    expect(shortAge(50 * HOUR)).toBe("2d")
  })
})

describe("ageRange", () => {
  it("spans the freshest source to the stalest", () => {
    expect(ageRange(14 * MINUTE, 9 * HOUR)).toBe("14m – 9h ago")
  })

  it("collapses to one age when both ends round the same", () => {
    expect(ageRange(3 * HOUR, 3 * HOUR + 20 * MINUTE)).toBe("3h ago")
    expect(ageRange(0, 20_000)).toBe("just now")
  })
})

describe("sourceAges", () => {
  const now = Date.parse("2026-12-02T12:00:00Z")
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a two-source slice of the record
  const names = { metr: "METR", arena: "Arena Text" } as Parameters<typeof sourceAges>[1]

  it("orders freshest first, puts sources without data last, and names the catalog", () => {
    const ages = sourceAges(
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a three-source slice of the record
      {
        arena: null,
        metr: "2026-12-02T09:00:00Z",
        modelsDev: "2026-12-02T11:46:00Z",
      } as Parameters<typeof sourceAges>[0],
      names,
      now,
    )

    expect(ages).toEqual([
      {
        key: "modelsDev",
        name: "models.dev catalog",
        logo: "modelsDevListing",
        ageMs: 14 * MINUTE,
      },
      { key: "metr", name: "METR", logo: "metr", ageMs: 3 * HOUR },
      { key: "arena", name: "Arena Text", logo: "arena", ageMs: null },
    ])
  })
})
