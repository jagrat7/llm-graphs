import { decode, encode } from "jpeg-js"

/** A JPEG scaled down to fit its longest side in `maxSide`, each pixel the average of the area it covers. */
export function shrinkJpeg(jpeg: Buffer, maxSide: number) {
  const source = decode(jpeg, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 40 })
  const factor = Math.max(1, Math.max(source.width, source.height) / maxSide)
  const width = Math.floor(source.width / factor)
  const height = Math.floor(source.height / factor)
  const data = new Uint8Array(width * height * 4)
  const span = (index: number, limit: number) => {
    const start = Math.floor(index * factor)
    return [start, Math.min(limit, Math.max(start + 1, Math.floor((index + 1) * factor)))]
  }

  for (let y = 0; y < height; y++) {
    const [top, bottom] = span(y, source.height)
    for (let x = 0; x < width; x++) {
      const [left, right] = span(x, source.width)
      const area = (bottom - top) * (right - left)
      for (let channel = 0; channel < 4; channel++) {
        let sum = 0
        for (let sy = top; sy < bottom; sy++) {
          for (let sx = left; sx < right; sx++) {
            sum += source.data[(sy * source.width + sx) * 4 + channel]
          }
        }
        data[(y * width + x) * 4 + channel] = sum / area
      }
    }
  }
  return { width, height, data: encode({ width, height, data }, 85).data }
}
