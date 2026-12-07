import { fc, it } from "@fast-check/vitest"
import { encode } from "jpeg-js"
import { PNG } from "pngjs"
import { expect } from "vitest"

import { fitImage } from "./fit-image"
import { imageSize } from "./hn-posts"

const jpeg = (width: number, height: number) =>
  Buffer.from(
    encode({ width, height, data: new Uint8Array(width * height * 4).fill(128) }, 80).data,
  )

function png(width: number, height: number) {
  const image = new PNG({ width, height })
  image.data.fill(200)
  return PNG.sync.write(image)
}

const LIMITS = { minSide: 10, maxSide: 40 }

it.prop(
  [
    fc.integer({ min: 1, max: 120 }),
    fc.integer({ min: 1, max: 120 }),
    fc.constantFrom("png", "jpeg"),
  ],
  { numRuns: 40 },
)(
  "fits any image within the sides it's given at one scale of its own, refusing only a shape no scale fits",
  (width, height, format) => {
    const bytes = format === "png" ? png(width, height) : jpeg(width, height)
    const fitted = fitImage(bytes, { format, width, height }, LIMITS)
    const [shortest, longest] = [Math.min(width, height), Math.max(width, height)]

    if (fitted == null) {
      expect(LIMITS.minSide / shortest).toBeGreaterThan(LIMITS.maxSide / longest)
      return
    }
    const size = imageSize(Buffer.from(fitted))
    if (!size) throw new Error("fitImage wrote an image it can't read")
    for (const side of [size.width, size.height]) {
      expect(side).toBeGreaterThanOrEqual(LIMITS.minSide)
      expect(side).toBeLessThanOrEqual(LIMITS.maxSide)
    }
    const lowest = Math.max((size.width - 0.5) / width, (size.height - 0.5) / height)
    const highest = Math.min((size.width + 0.5) / width, (size.height + 0.5) / height)
    expect(lowest).toBeLessThanOrEqual(highest)
  },
)
