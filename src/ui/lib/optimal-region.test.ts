import { describe, expect } from "vitest"
import { fc, it } from "@fast-check/vitest"

import { idealEnd, METRICS } from "#/ui/lib/metrics"
import { optimalRegion } from "#/ui/lib/optimal-region"

const metric = fc.constantFrom(...METRICS)

describe("optimalRegion", () => {
  it.prop({ x: metric, y: metric, z: metric })(
    "takes the better half of every axis that has one and the whole of any other",
    (metrics) => {
      const region = optimalRegion(metrics)
      const directed = Object.values(metrics).filter((each) => idealEnd(each) != null)

      if (directed.length < 2) {
        expect(region).toBeNull()
        return
      }
      for (const axis of ["x", "y", "z"] as const) {
        const end = idealEnd(metrics[axis])

        expect(region?.spans[axis]).toEqual(
          end === "higher"
            ? { from: 0.5, to: 1 }
            : end === "lower"
              ? { from: 0, to: 0.5 }
              : { from: 0, to: 1 },
        )
      }
    },
  )
})
