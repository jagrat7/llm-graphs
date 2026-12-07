import { describe, expect } from "vitest"
import { fc, it } from "@fast-check/vitest"
import fixture from "../../model-aggregator/fixtures/automation-bench.json"
import { AutomationBenchProvider, parseAutomationModule } from "./automation-bench"

/** Effort words the leaderboard prints last in a label's brackets, and what each one means. */
const EFFORTS = [
  ["Max", "on", "max"],
  ["XHigh", "on", "xhigh"],
  ["High", "on", "high"],
  ["Medium", "on", "medium"],
  ["Low", "on", "low"],
  ["Minimal", "on", "minimal"],
  ["Between tools", "on", "between tools"],
  ["None", "off", "unknown"],
] as const

/** Names as the leaderboard prints them, and the id each joins under. */
const MODELS = [
  ["Claude Sonnet 5.5", "claude-sonnet-5-5"],
  ["Claude Opus 5", "claude-opus-5"],
  ["GPT 6 Luna", "gpt-6-luna"],
  ["GPT-5.6 Sol", "gpt-5-6-sol"],
  ["Gemma 4 31B", "gemma-4-31b"],
  ["Kimi K3", "kimi-k3"],
] as const

/** A cost cell's footnote: `†` a dedicated deployment, `*` list pricing, `‡` cached pricing. */
const MARKERS = ["", "*", "†", "‡"] as const

const run = fc.record({
  model: fc.constantFrom(...MODELS),
  effort: fc.option(fc.constantFrom(...EFFORTS), { nil: undefined }),
  policy: fc.constantFrom(undefined, "default fallbacks"),
  hundredths: fc.integer({ min: 0, max: 10_000 }),
  cost: fc.option(fc.integer({ min: 0, max: 100_000 }), { nil: null }),
  marker: fc.constantFrom(...MARKERS),
})
type Run = typeof run extends fc.Arbitrary<infer T> ? T : never

function label({ model, effort, policy }: Run) {
  const setting = [policy, effort?.[0]].filter(Boolean).join(", ")
  return setting ? `${model[0]} (${setting})` : model[0]
}

function costCell({ cost, marker }: Run) {
  return cost == null ? "—" : `$${(cost / 100).toLocaleString("en-US")}${marker}`
}

function script(runs: Array<Run>, scores = runs.map((entry) => `${entry.hundredths / 100}%`)) {
  const tuples = runs.map(
    (entry, index) =>
      `[${index + 1},\`${label(entry)}\`,\`${scores[index]}\`,\`${costCell(entry)}\`]`,
  )
  return `const a=1,version=\`1.0.6\`,table=[${tuples.join(",")}];export default table`
}

const runs = fc.uniqueArray(run, { minLength: 1, maxLength: 12, selector: label })

describe("AutomationBench leaderboard module", () => {
  it.prop([runs])(
    "reads each run's effort and fallback policy apart from its name, and its cost as footnoted",
    (published) => {
      const payload = parseAutomationModule(script(published))
      const rows = new AutomationBenchProvider().toMetricRows(payload)

      expect(payload.dropped).toEqual([])
      expect(rows).toHaveLength(published.length)
      rows.forEach((row, index) => {
        const entry = published[index]
        expect(row).toMatchObject({
          rawId: label(entry),
          sourceModelId: entry.model[1],
          mode: entry.effort?.[1] ?? "unknown",
          level: entry.effort?.[2] ?? "unknown",
          metrics: {
            score: entry.hundredths / 100,
            costPerTask: entry.cost == null || entry.marker === "†" ? null : entry.cost / 100,
          },
        })
        expect(row.configuration).toBe(entry.policy)
        expect(row.configurationKnown).toBe(entry.effort ? undefined : false)
        expect(payload.rows[index].costNote ?? "").toMatch(
          entry.cost == null
            ? /not reported/
            : { "": /^$/, "*": /list pricing/, "†": /Dedicated deployment/, "‡": /cached-token/ }[
                entry.marker
              ],
        )
      })
    },
  )

  it.prop([runs, fc.nat()])(
    "keeps a run that fell back to another model apart, without that model's partial cost",
    (published, at) => {
      const fallback = { ...published[at % published.length], effort: undefined, policy: undefined }
      const name = `${fallback.model[0]} (with Opus 5 Fallback)`
      const module = script(published).replace(
        /\]\];export/,
        `],[99,\`${name}\`,\`31.4%\`,\`${costCell(fallback)}\`]];export`,
      )
      const row = new AutomationBenchProvider()
        .toMetricRows(parseAutomationModule(module))
        .find((candidate) => candidate.rawId === name)

      expect(row).toMatchObject({
        sourceModelId: `${fallback.model[1]}-with-opus-5-fallback`,
        configuration: "with Opus 5 Fallback",
        metrics: { score: 31.4, costPerTask: null },
        metadata: { name },
      })
    },
  )

  it.prop([
    runs,
    fc.array(fc.nat(), { minLength: 1, maxLength: 4 }),
    fc.constantFrom("101%", "n/a", "12"),
  ])(
    "drops a run whose score isn't a percentage in range, and keeps the rest",
    (published, malformedAt, malformed) => {
      const broken = new Set(malformedAt.map((index) => index % published.length))
      const scores = published.map((entry, index) =>
        broken.has(index) ? malformed : `${entry.hundredths / 100}%`,
      )
      const module = script(published, scores)
      if (broken.size === published.length) {
        expect(() => parseAutomationModule(module)).toThrow(/no parseable rows/)
        return
      }
      const payload = parseAutomationModule(module)

      expect(payload.dropped.map((dropped) => dropped.id)).toEqual(
        published.filter((_, index) => broken.has(index)).map(label),
      )
      expect(payload.rows.map((row) => row.label)).toEqual(
        published.filter((_, index) => !broken.has(index)).map(label),
      )
    },
  )

  it.prop([runs, fc.stringMatching(/^\d\.\d\.\d$/).filter((version) => version !== "1.0.6")])(
    "refuses another version of the leaderboard, or a module without its table",
    (published, version) => {
      expect(() => parseAutomationModule(script(published).replace("1.0.6", version))).toThrow(
        /version/,
      )
      expect(() => parseAutomationModule("globalThis.sideEffect = true")).toThrow(/schema/)
    },
  )
})

describe("AutomationBench's published labels", () => {
  const rows = new AutomationBenchProvider().toMetricRows(fixture.payload)
  const byLabel = (rawId: string) => rows.find((row) => row.rawId === rawId)

  it("reads Between tools as the level, beside the model's other efforts", () => {
    expect(byLabel("Claude Sonnet 5.5 (default fallbacks, Between tools)")).toMatchObject({
      sourceModelId: "claude-sonnet-5-5",
      level: "between tools",
      configuration: "default fallbacks",
    })
  })

  it("keeps a bracketed qualifier that isn't an effort in the model's id", () => {
    const [row] = new AutomationBenchProvider().toMetricRows({
      rows: [
        {
          rank: 1,
          label: "Gemini 3.1 Pro (preview) (High)",
          score: 8.68,
          cost: 0.3,
          costNote: null,
        },
      ],
      dropped: [],
    })

    expect(row).toMatchObject({ sourceModelId: "gemini-3-1-pro-(preview)", level: "high" })
  })
})
