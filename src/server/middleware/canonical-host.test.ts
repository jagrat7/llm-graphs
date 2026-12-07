import { describe, expect, it } from "vitest"

import { canonicalRedirectUrl } from "./canonical-host"

describe("canonicalRedirectUrl", () => {
  it("does nothing when CANONICAL_HOST is unset or blank", () => {
    expect(canonicalRedirectUrl("https://llm-graphs.jr7.dev/?x=cost&y=score", undefined)).toBeNull()
    expect(canonicalRedirectUrl("https://llm-graphs.jr7.dev/?x=cost&y=score", "   ")).toBeNull()
  })

  it("redirects the legacy domain while keeping path and query", () => {
    expect(
      canonicalRedirectUrl(
        "https://llm-graphs.jr7.dev/?x=cost&y=score&ySource=arena",
        "aiempirically.fyi",
      ),
    ).toBe("https://aiempirically.fyi/?x=cost&y=score&ySource=arena")

    expect(
      canonicalRedirectUrl("http://llm-graphs.jr7.dev:8080/examples", "aiempirically.fyi"),
    ).toBe("https://aiempirically.fyi/examples")
  })

  it("redirects the www alias to the bare canonical host", () => {
    expect(
      canonicalRedirectUrl("https://www.aiempirically.fyi/llms.txt", "aiempirically.fyi"),
    ).toBe("https://aiempirically.fyi/llms.txt")
  })

  it("normalizes scheme, case and trailing slash on CANONICAL_HOST", () => {
    expect(
      canonicalRedirectUrl("https://llm-graphs.jr7.dev/examples", "https://AIEMPIRICALLY.FYI/"),
    ).toBe("https://aiempirically.fyi/examples")
  })

  it("leaves the canonical host, healthchecks and other hosts untouched", () => {
    expect(
      canonicalRedirectUrl("https://aiempirically.fyi/?x=cost", "aiempirically.fyi"),
    ).toBeNull()
    expect(
      canonicalRedirectUrl("https://llm-graphs.jr7.dev/api/health", "aiempirically.fyi"),
    ).toBeNull()
    expect(canonicalRedirectUrl("http://localhost:3000/?x=cost", "aiempirically.fyi")).toBeNull()
    expect(
      canonicalRedirectUrl("https://llm-graphs-staging.up.railway.app/", "aiempirically.fyi"),
    ).toBeNull()
    expect(
      canonicalRedirectUrl("https://healthcheck.railway.app/api/health", "aiempirically.fyi"),
    ).toBeNull()
  })

  it("never loops if CANONICAL_HOST is still the legacy host", () => {
    expect(canonicalRedirectUrl("https://llm-graphs.jr7.dev/", "llm-graphs.jr7.dev")).toBeNull()
  })
})
