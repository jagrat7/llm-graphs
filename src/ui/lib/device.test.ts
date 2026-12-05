import { describe, expect, it } from "vitest"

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

describe("isPhone", () => {
  it("reads phones from their user agent when no hint says", () => {
    expect(isPhone(null, IPHONE)).toBe(true)
    expect(isPhone(undefined, ANDROID_PHONE)).toBe(true)
    expect(isPhone(null, FIREFOX_ANDROID)).toBe(true)
    expect(isPhone(null, ANDROID_TABLET)).toBe(false)
    expect(isPhone(null, DESKTOP)).toBe(false)
    expect(isPhone(null, "")).toBe(false)
  })

  it("trusts the client hint, as header or as the browser's own value, over the user agent", () => {
    expect(isPhone("?1", DESKTOP)).toBe(true)
    expect(isPhone("?0", ANDROID_PHONE)).toBe(false)
    expect(isPhone(true, DESKTOP)).toBe(true)
    expect(isPhone(false, ANDROID_PHONE)).toBe(false)
  })
})
