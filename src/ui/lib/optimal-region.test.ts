import { describe, expect, it } from "vitest"

import { optimalRegion } from "#/ui/lib/optimal-region"

describe("optimalRegion", () => {
  it("takes the better half of every axis", () => {
    expect(optimalRegion({ x: "cost", y: "score", z: "price" })).toEqual({
      spans: { x: { from: 0, to: 0.5 }, y: { from: 0.5, to: 1 }, z: { from: 0, to: 0.5 } },
      corner: { x: 0, y: 1, z: 0 },
    })
  })

  it("runs the whole way along an axis with no better end", () => {
    expect(optimalRegion({ x: "votes", y: "score", z: "speed" })).toEqual({
      spans: { x: { from: 0, to: 1 }, y: { from: 0.5, to: 1 }, z: { from: 0.5, to: 1 } },
      corner: { x: 0.5, y: 1, z: 1 },
    })
  })

  it("draws none when fewer than two axes have a better end", () => {
    expect(optimalRegion({ x: "votes", y: "score", z: "votes" })).toBeNull()
  })
})
