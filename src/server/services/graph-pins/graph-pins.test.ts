import { expect, it } from "vitest"

import { SourceCache } from "../cache/cache"

import { GraphPinsService } from "./index"

it("replaces one tab's pins and keeps the others", async () => {
  await GraphPinsService.set("video", ["seedance-2-5"])
  await GraphPinsService.set("image", ["seedream-5-0"])

  expect(await GraphPinsService.set("video", ["seedance-2-0", "veo-3-1"])).toEqual({
    video: ["seedance-2-0", "veo-3-1"],
    image: ["seedream-5-0"],
  })
})

it("keeps both of two tabs pinned at the same time", async () => {
  await Promise.all([
    GraphPinsService.set("video", ["seedance-2-5"]),
    GraphPinsService.set("image", ["seedream-5-0"]),
  ])

  expect(await GraphPinsService.read()).toMatchObject({
    video: ["seedance-2-5"],
    image: ["seedream-5-0"],
  })
})

it("hands a tab back to the code's pins on null, and keeps an empty list as no pins", async () => {
  await GraphPinsService.set("video", ["seedance-2-5"])
  await GraphPinsService.set("image", [])

  expect(await GraphPinsService.set("video", null)).toEqual({ image: [] })
})

it("leaves a tab whose pins it can't read to the code, and reads the rest", async () => {
  await GraphPinsService.set("image", ["seedream-5-0"])
  await new SourceCache().writeSharedHashField("llm-scores:graph-pins:v1", "video", "seedance")

  expect(await GraphPinsService.read()).toEqual({ image: ["seedream-5-0"] })
})
