import { describe, expect } from "vitest"
import { fc, it } from "@fast-check/vitest"
import { CursorBenchProvider, parseCursorBenchPage } from "./cursor-bench"

const HEADERS = ["", "Model", "Score", "Cost / task", "Tokens / task", "Steps / task"]

/** The page's effort spellings, and the level each one means. */
const EFFORTS = [
  ["Extra High", "on", "xhigh"],
  ["Xhigh", "on", "xhigh"],
  ["Max", "on", "max"],
  ["High", "on", "high"],
  ["Medium", "on", "medium"],
  ["Low", "on", "low"],
  ["Minimal", "on", "minimal"],
  ["None", "off", "unknown"],
] as const

/** Names as the page prints them, the id they join under, and their lab. */
const MODELS = [
  ["Opus 5.5", "claude-opus-5-5", "Anthropic"],
  ["Sonnet 5", "claude-sonnet-5", "Anthropic"],
  ["Fable 5.1", "claude-fable-5-1", "Anthropic"],
  ["Haiku 4.5", "claude-haiku-4-5", "Anthropic"],
  ["GPT-5.6 Sol", "gpt-5-6-sol", "OpenAI"],
  ["Grok 4.7", "grok-4-7", "xAI"],
  ["GLM 5.3 Flash", "glm-5-3-flash", "Z.AI"],
  ["Composer 2.5", "composer-2-5", "Cursor"],
  ["Kestrel 2", "kestrel-2", null],
] as const

function row(columns: Array<string>) {
  return `<tr>${["1", ...columns].map((value) => `<td>${value}</td>`).join("")}</tr>`
}

function page(rows: string, { title = "CursorBench 4.1", headers = HEADERS } = {}) {
  const head = headers.map((value) => `<th><span>${value}</span></th>`).join("")
  return `<h1>${title}</h1><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`
}

/** React splits a cell's text with empty comments; the reader must see through them. */
const split = (text: string, at: number) => `${text.slice(0, at)}<!-- -->${text.slice(at)}`

const run = fc.record({
  model: fc.constantFrom(...MODELS),
  effort: fc.option(fc.constantFrom(...EFFORTS), { nil: undefined }),
  effortCase: fc.constantFrom("as published", "lower"),
  hundredths: fc.integer({ min: 0, max: 10_000 }),
  cost: fc.option(fc.integer({ min: 0, max: 5_000 }), { nil: null }),
  tokens: fc.option(fc.nat(5_000_000), { nil: null }),
  steps: fc.option(fc.nat(1_000), { nil: null }),
  splitAt: fc.nat(3),
})
type Run = typeof run extends fc.Arbitrary<infer T> ? T : never

function label({ model, effort, effortCase }: Run) {
  if (!effort) return model[0]
  return `${model[0]} ${effortCase === "lower" ? effort[0].toLowerCase() : effort[0]}`
}

function cells(published: Run) {
  const score = `${published.hundredths / 100}%`
  return [
    `<span>${label(published)}</span>`,
    split(score, published.splitAt),
    published.cost == null ? "—" : split(`$${published.cost / 100}`, 1),
    published.tokens == null ? "—" : published.tokens.toLocaleString("en-US"),
    published.steps == null ? "N/A" : String(published.steps),
  ]
}

const runs = fc.uniqueArray(run, { minLength: 1, maxLength: 12, selector: label })

describe("CursorBench page", () => {
  it.prop([runs, fc.array(fc.nat(), { maxLength: 4 })])(
    "keeps every run in page order with its own effort, and drops a score out of range",
    (published, malformedAt) => {
      const broken = new Set(malformedAt.map((index) => index % published.length))
      const html = page(
        published
          .map((entry, index) => {
            const columns = cells(entry)
            if (broken.has(index)) columns[1] = `${100 + entry.hundredths / 100 + 0.01}%`
            return row(columns)
          })
          .join(""),
      )
      const kept = published.filter((_, index) => !broken.has(index))
      if (kept.length === 0) {
        expect(() => parseCursorBenchPage(html)).toThrow(/no parseable rows/)
        return
      }
      const payload = parseCursorBenchPage(html)

      expect(payload.dropped.map((dropped) => dropped.id)).toEqual(
        published.filter((_, index) => broken.has(index)).map(label),
      )
      expect(payload.rows).toEqual(
        kept.map((entry) => ({
          name: label(entry),
          score: entry.hundredths / 100,
          cost: entry.cost == null ? null : entry.cost / 100,
          tokens: entry.tokens,
          steps: entry.steps,
        })),
      )

      const rows = new CursorBenchProvider().toMetricRows(payload)
      rows.forEach((metricRow, index) => {
        const { model, effort } = kept[index]
        expect(metricRow).toMatchObject({
          sourceModelId: model[1],
          rawId: label(kept[index]),
          mode: effort?.[1] ?? "unknown",
          level: effort?.[2] ?? "unknown",
          harness: "Cursor agent · CursorBench 4.1",
          metrics: {
            score: kept[index].hundredths / 100,
            outputTokensPerTask: kept[index].tokens,
          },
          metadata: { creator: model[2] },
        })
        // Every run shares the agent: it keeps the run apart from other harnesses but isn't shown.
        expect(metricRow.configuration).toBeUndefined()
        expect(metricRow.configurationKnown).toBe(effort ? undefined : false)
      })
    },
  )

  it.prop([runs, fc.nat(), fc.boolean()])(
    "refuses a run listed twice, even when one copy's measurements are malformed",
    (published, at, malformed) => {
      const twice = published[at % published.length]
      const copy = cells(twice)
      if (malformed) copy[1] = "101%"
      const html = page([...published.map((entry) => row(cells(entry))), row(copy)].join(""))

      expect(() => parseCursorBenchPage(html)).toThrow(/duplicate/)
    },
  )

  it.prop([
    runs,
    fc.stringMatching(/^CursorBench \d\.\d$/).filter((title) => title !== "CursorBench 4.1"),
  ])("refuses another revision of the benchmark", (published, title) => {
    const rows = published.map((entry) => row(cells(entry))).join("")

    expect(() => parseCursorBenchPage(page(rows, { title }))).toThrow(/version/)
    expect(() => parseCursorBenchPage(`${page(rows)}<h1>${title}</h1>`)).toThrow(/version/)
  })

  it.prop([runs, fc.nat(HEADERS.length - 1), fc.constantFrom("Cost / evaluation", "Rank", "")])(
    "refuses a table whose columns changed meaning",
    (published, at, heading) => {
      fc.pre(HEADERS[at] !== heading)
      const headers = HEADERS.map((value, index) => (index === at ? heading : value))
      const rows = published.map((entry) => row(cells(entry))).join("")

      expect(() => parseCursorBenchPage(page(rows, { headers }))).toThrow(/columns/)
    },
  )
})
