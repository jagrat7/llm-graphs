import { decode, encode } from "jpeg-js"

/**
 * A JPEG scaled down by the smallest whole factor that fits its longest side in `maxSide`, each
 * pixel the average of the block it replaces.
 */
export function shrinkJpeg(jpeg: Buffer, maxSide: number) {
  const source = decode(jpeg, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 40 })
  const factor = Math.ceil(Math.max(source.width, source.height) / maxSide)
  const width = Math.floor(source.width / factor)
  const height = Math.floor(source.height / factor)
  const data = new Uint8Array(width * height * 4)
  const block = factor * factor

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let channel = 0; channel < 4; channel++) {
        let sum = 0
        for (let dy = 0; dy < factor; dy++) {
          const row = (y * factor + dy) * source.width
          for (let dx = 0; dx < factor; dx++) {
            sum += source.data[(row + x * factor + dx) * 4 + channel]
          }
        }
        data[(y * width + x) * 4 + channel] = sum / block
      }
    }
  }
  return { width, height, data: encode({ width, height, data }, 85).data }
}
