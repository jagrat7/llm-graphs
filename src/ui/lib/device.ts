import { createIsomorphicFn } from "@tanstack/react-start"
import { getRequestHeader } from "@tanstack/react-start/server"
import { createContext, useContext } from "react"

const PHONE_USER_AGENT = /Mobi|iPhone|iPod|Android.*Mobile/i

/** Chromium's `Sec-CH-UA-Mobile` hint where there is one, else the user agent's own words. */
export function isPhone(mobileHint: string | boolean | null | undefined, userAgent: string) {
  if (mobileHint != null) return mobileHint === true || mobileHint === "?1"

  return PHONE_USER_AGENT.test(userAgent)
}

/**
 * Whether this reader is on a phone, which opens a sparser chart. The server decides from the
 * page request and the browser from the same signals, so hydration draws what the HTML did. It says
 * nothing about the layout; see `viewport.ts`.
 */
export const readPhone = createIsomorphicFn()
  .server(() => isPhone(getRequestHeader("sec-ch-ua-mobile"), getRequestHeader("user-agent") ?? ""))
  .client(() => {
    const hints = (navigator as Navigator & { userAgentData?: { mobile: boolean } }).userAgentData

    return isPhone(hints?.mobile, navigator.userAgent)
  })

/** The request's phone check, handed down by the root route; false outside a router. */
export const PhoneContext = createContext(false)

export function usePhone() {
  return useContext(PhoneContext)
}
