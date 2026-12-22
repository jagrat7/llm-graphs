import { describe, expect } from "vitest"
import { fc, it } from "@fast-check/vitest"
import { PerspectiveCamera, Vector3 } from "three"

import { lensWidening, PLOT_CAMERA_FOV, plotCameraFov } from "#/ui/lib/plot-camera"

const aspect = fc.double({ min: 0.2, max: 5, noNaN: true })

describe("perspective chart framing", () => {
  // Regression: dabab1c, a phone-width viewport clipped the 3D cube's corners.
  it.prop([aspect])("keeps every cube corner visible at any viewport aspect", (ratio) => {
    const camera = new PerspectiveCamera(plotCameraFov(ratio), ratio, 0.1, 60)
    camera.position.set(3.2512149975, 2.2019064465, 3.7069136813)
    camera.lookAt(0, 0, 0)
    camera.updateMatrixWorld()
    for (const x of [-1, 1])
      for (const y of [-1, 1])
        for (const z of [-1, 1]) {
          const projected = new Vector3(x, y, z).project(camera)
          expect(Math.abs(projected.x)).toBeLessThan(1)
          expect(Math.abs(projected.y)).toBeLessThan(1)
          expect(projected.z).toBeLessThan(1)
        }
  })

  it.prop([aspect, aspect])("widens the view only as the viewport narrows", (left, right) => {
    const [narrow, wide] = left <= right ? [left, right] : [right, left]

    expect(plotCameraFov(narrow)).toBeGreaterThanOrEqual(plotCameraFov(wide))
    expect(plotCameraFov(wide)).toBeGreaterThanOrEqual(PLOT_CAMERA_FOV - 1e-9)
    expect(plotCameraFov(narrow)).toBeLessThan(180)
    if (narrow >= 1) expect(plotCameraFov(narrow)).toBeCloseTo(PLOT_CAMERA_FOV)
  })

  it.prop([aspect, fc.double({ min: 0, max: 0.5, noNaN: true })])(
    "clears a gutter beside the cube without closing in on a wide viewport",
    (ratio, gutter) => {
      const fov = plotCameraFov(ratio, gutter)

      expect(fov).toBeGreaterThanOrEqual(plotCameraFov(ratio) - 1e-9)
      if (ratio * (1 - gutter) < 1) {
        // The cube's half-width on screen, as a share of the usual lens's square frame.
        expect(1 / lensWidening(fov) / ratio).toBeCloseTo(1 - gutter)
      }
    },
  )

  it.prop([fc.oneof(fc.constantFrom(0, NaN, Infinity, -Infinity), fc.double({ max: 0 }))])(
    "keeps desktop framing for an unmeasured viewport",
    (ratio) => {
      expect(plotCameraFov(ratio)).toBe(PLOT_CAMERA_FOV)
    },
  )
})
