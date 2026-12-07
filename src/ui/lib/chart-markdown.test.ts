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
  it.each([
    ["Claude Code", "text/markdown, text/html, */*", true],
    [
      "Cursor",
      "text/markdown,text/html;q=0.9,application/xhtml+xml;q=0.8,application/xml;q=0.7,image/webp;q=0.6,*/*;q=0.5",
      true,
    ],
    ["Cursor, later", "text/markdown, text/plain;q=0.9, */*;q=0.8", true],
    [
      "OpenCode",
      "text/markdown;q=1.0, text/x-markdown;q=0.9, text/plain;q=0.8, text/html;q=0.7, */*;q=0.1",
      true,
    ],
    [
      "Codex",
      "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.9",
      false,
    ],
    ["Gemini CLI", "*/*", false],
    ["a browser", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", false],
    ["HTML ranked above markdown", "text/html, text/markdown;q=0.5", false],
    ["markdown refused", "text/markdown;q=0", false],
    ["HTML ranked above markdown through text/*", "text/markdown;q=0.5, text/*", false],
    ["HTML ranked above markdown through */*", "text/markdown;q=0.5, */*", false],
    ["no header", null, false],
  ])("%s", (_agent, accept, expected) => {
    expect(prefersMarkdown(accept)).toBe(expected)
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
