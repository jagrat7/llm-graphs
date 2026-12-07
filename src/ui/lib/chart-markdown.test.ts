import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import { prefersMarkdown } from "./chart-markdown"

const quality = fc.integer({ min: 0, max: 1000 }).map((q) => q / 1000)

/** An Accept header's ranges, each media type once, some weighted. */
const ranges = fc.uniqueArray(
  fc.record({
    type: fc.constantFrom(
      "text/markdown",
      "text/html",
      "text/*",
      "*/*",
      "text/plain",
      "text/x-markdown",
      "application/xhtml+xml",
      "application/json",
      "image/webp",
    ),
    q: fc.option(quality, { nil: undefined }),
  }),
  { selector: (range) => range.type },
)

function header(list: ReadonlyArray<{ type: string; q?: number }>) {
  return list.map(({ type, q }) => (q == null ? type : `${type};q=${q}`)).join(", ")
}

describe("prefersMarkdown", () => {
  // Regression: 87eb628, HTML named only through `text/*` or `*/*` counted as unwanted, so a
  // browser-like header ranking a wildcard above markdown still got markdown.
  it.prop([ranges])("weighs HTML left unnamed as its most specific wildcard does", (list) => {
    const unnamed = list.filter((range) => range.type !== "text/html")
    const wildcard =
      unnamed.find((range) => range.type === "text/*") ??
      unnamed.find((range) => range.type === "*/*")
    const weight = wildcard == null ? 0 : (wildcard.q ?? 1)

    expect(prefersMarkdown(header(unnamed))).toBe(
      prefersMarkdown(header([...unnamed, { type: "text/html", q: weight }])),
    )
  })

  it.prop([fc.oneof(fc.string(), fc.constant(null))])(
    "answers any header without throwing",
    (accept) => {
      expect(typeof prefersMarkdown(accept)).toBe("boolean")
    },
  )

  it.prop([
    ranges.chain((list) =>
      fc.tuple(fc.constant(list), fc.shuffledSubarray(list, { minLength: list.length })),
    ),
  ])("reads the same however the ranges are ordered, spaced or cased", ([list, shuffled]) => {
    const answer = prefersMarkdown(header(list))

    expect(prefersMarkdown(header(shuffled))).toBe(answer)
    expect(prefersMarkdown(header(list).replaceAll(", ", ",").replaceAll(";", " ; "))).toBe(answer)
    expect(prefersMarkdown(header(list).toUpperCase())).toBe(answer)
  })

  it.prop([ranges])(
    "prefers markdown once it is ranked at the top, and never once it is refused",
    (list) => {
      const others = list.filter((range) => range.type !== "text/markdown")

      expect(prefersMarkdown(header([...others, { type: "text/markdown" }]))).toBe(true)
      expect(prefersMarkdown(header([...others, { type: "text/markdown", q: 0 }]))).toBe(false)
    },
  )

  it.prop([ranges, quality, quality])(
    "never stops preferring markdown when markdown is ranked higher",
    (list, low, high) => {
      fc.pre(low <= high)
      const others = list.filter((range) => range.type !== "text/markdown")

      if (prefersMarkdown(header([...others, { type: "text/markdown", q: low }])))
        expect(prefersMarkdown(header([...others, { type: "text/markdown", q: high }]))).toBe(true)
    },
  )
})
