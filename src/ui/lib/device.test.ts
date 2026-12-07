import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import { isPhone } from "./device"

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
const ANDROID_PHONE =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
const ANDROID_TABLET =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
const FIREFOX_ANDROID = "Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0"
const DESKTOP =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

const userAgent = fc.oneof(
  fc.constantFrom(IPHONE, ANDROID_PHONE, ANDROID_TABLET, FIREFOX_ANDROID, DESKTOP),
  fc.string(),
)

describe("isPhone", () => {
  it("reads phones from their user agent when no hint says", () => {
    expect(isPhone(null, IPHONE)).toBe(true)
    expect(isPhone(undefined, ANDROID_PHONE)).toBe(true)
    expect(isPhone(null, FIREFOX_ANDROID)).toBe(true)
    expect(isPhone(null, ANDROID_TABLET)).toBe(false)
    expect(isPhone(null, DESKTOP)).toBe(false)
    expect(isPhone(null, "")).toBe(false)
  })

  it.prop([userAgent, userAgent, fc.oneof(fc.boolean(), fc.constantFrom("?1", "?0"), fc.string())])(
    "trusts the client hint, as header or as the browser's own value, over the user agent",
    (agent, otherAgent, hint) => {
      expect(isPhone(hint, agent)).toBe(isPhone(hint, otherAgent))
      if (hint === "?1" || hint === true) expect(isPhone(hint, DESKTOP)).toBe(true)
      if (hint === "?0" || hint === false) expect(isPhone(hint, IPHONE)).toBe(false)
    },
  )
})
