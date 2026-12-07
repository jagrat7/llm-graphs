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

it("hands a tab back to the code's pins on null", async () => {
  await GraphPinsService.set("video", [])
  await GraphPinsService.set("image", ["seedream-5-0"])

  expect(await GraphPinsService.set("video", null)).toEqual({ image: ["seedream-5-0"] })
})

it("reads pins it can't parse as none", async () => {
  await new SourceCache().writeShared("llm-scores:graph-pins:v1", { video: "seedance-2-5" })

  expect(await GraphPinsService.read()).toEqual({})
})
