import { decode, encode } from "jpeg-js"
import { PNG } from "pngjs"

/** The most pixels decoded, read from the header first, so a small file claiming huge sides is refused. */
const MAX_PIXELS = 40_000_000

/** The source rows or columns, `[start, end)`, that output row or column `index` of `size` covers. */
function span(index: number, size: number, limit: number) {
  const start = Math.min(limit - 1, Math.floor((index * limit) / size))
  return [start, Math.max(start + 1, Math.min(limit, Math.floor(((index + 1) * limit) / size)))]
}

/**
 * A PNG or JPEG resampled to a JPEG with every side within `minSide` and `maxSide`, or null when
 * its shape can't fit both. Shrinking averages the area each pixel covers; transparency goes white.
 */
export function fitImage(
  bytes: Buffer,
  size: { format: "png" | "jpeg"; width: number; height: number },
  { minSide, maxSide }: { minSide: number; maxSide: number },
) {
  if (size.width * size.height > MAX_PIXELS) return null
  const source =
    size.format === "png"
      ? PNG.sync.read(bytes)
      : decode(bytes, {
          useTArray: true,
          formatAsRGBA: true,
          maxResolutionInMP: MAX_PIXELS / 1_000_000,
        })
  const longest = Math.max(source.width, source.height)
  const shortest = Math.min(source.width, source.height)
  const scale = longest > maxSide ? maxSide / longest : shortest < minSide ? minSide / shortest : 1
  const width = Math.round(source.width * scale)
  const height = Math.round(source.height * scale)
  if (Math.min(width, height) < minSide || Math.max(width, height) > maxSide) return null

  const data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    const [top, bottom] = span(y, height, source.height)
    for (let x = 0; x < width; x++) {
      const [left, right] = span(x, width, source.width)
      const sums = [0, 0, 0]
      for (let sy = top; sy < bottom; sy++) {
        for (let sx = left; sx < right; sx++) {
          const at = (sy * source.width + sx) * 4
          const alpha = source.data[at + 3] / 255
          for (let channel = 0; channel < 3; channel++) {
            sums[channel] += source.data[at + channel] * alpha + 255 * (1 - alpha)
          }
        }
      }
      const area = (bottom - top) * (right - left)
      const at = (y * width + x) * 4
      for (let channel = 0; channel < 3; channel++) data[at + channel] = sums[channel] / area
      data[at + 3] = 255
    }
  }
  return encode({ width, height, data }, 85).data
}
