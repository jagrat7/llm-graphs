import { describe, expect } from "vitest"
import { fc, it } from "@fast-check/vitest"
import { AutomationBenchProvider } from "./automation-bench"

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
  /** A label's own footnote, such as `§` for launch-version results. */
  mark: fc.constantFrom("", "§"),
  passHat: fc.integer({ min: 0, max: 100 }),
  passOne: fc.integer({ min: 0, max: 10_000 }),
  hundredths: fc.integer({ min: 0, max: 10_000 }),
  cost: fc.option(fc.integer({ min: 0, max: 100_000 }), { nil: null }),
  marker: fc.constantFrom(...MARKERS),
})
type Run = typeof run extends fc.Arbitrary<infer T> ? T : never

function name({ model, effort, policy }: Run) {
  const setting = [policy, effort?.[0]].filter(Boolean).join(", ")
  return setting ? `${model[0]} (${setting})` : model[0]
}

const label = (entry: Run) => name(entry) + entry.mark

function costCell({ cost, marker }: Run) {
  return cost == null ? "—" : `$${(cost / 100).toLocaleString("en-US")}${marker}`
}

/** The 1.5 table: rank, label, pass@1, pass^5, pass@5, cost, Mastery, tool calls. */
function current(runs: Array<Run>, version = "1.5.3", trials = 5, passHats?: Array<string>) {
  const tuples = runs.map(
    (entry, index) =>
      `[${index + 1},\`${label(entry)}\`,\`${entry.passOne / 100}%\`,\`${passHats?.[index] ?? `${entry.passHat}%`}\`,\`${Math.min(100, entry.passHat + 10)}%\`,\`${costCell(entry)}\`,\`${entry.hundredths / 100}%\`,${entry.passHat}.5]`,
  )
  return `Re=\`${version}\`,G=100,K=${trials},ze={Sales:15,HR:25},Be=[${tuples.join(",")}],Ve=[]`
}

/** The 1.0 table: rank, label, strict pass rate, cost. */
function original(runs: Array<Run>) {
  const tuples = runs.map(
    (entry, index) =>
      `[${index + 1},\`${label(entry)}\`,\`${entry.hundredths / 100}%\`,\`${costCell(entry)}\`]`,
  )
  return `We=\`1.0.6\`,Ge=657,Ke=[${tuples.join(",")}],qe=[]`
}

function expectedCost(entry: Run) {
  return entry.cost == null || entry.marker === "†" ? null : entry.cost / 100
}

/** A board with no comparable task cost at all is refused, so each one prices at least one run. */
const priced = (list: Array<Run>) => list.some((entry) => expectedCost(entry) != null)
const runs = fc.uniqueArray(run, { minLength: 1, maxLength: 12, selector: name }).filter(priced)

describe("AutomationBench leaderboard module", () => {
  it.prop([runs, runs])(
    "scores 1.5 runs on pass^5 and keeps the 1.0.6 pass rate as the archive",
    (published, archived) => {
      const provider = new AutomationBenchProvider()
      const payload = provider.readModule(`${current(published)};${original(archived)}`)
      const rows = provider.toMetricRows(payload)

      expect(payload.dropped).toEqual([])
      expect(payload.editions).toMatchObject({
        original: "1.0.6",
        current: { version: "1.5.3" },
        archives: [{ version: "1.0.6" }],
      })
      expect(payload.editions?.candidate).toBeUndefined()
      expect(rows.map((row) => [row.rawId, row.metrics])).toEqual(
        published.map((entry) => [
          label(entry),
          { score: entry.passHat, costPerTask: expectedCost(entry) },
        ]),
      )
      expect(
        payload.editions?.archives[0]?.rows.map((row) => [row.rawId, row.metrics.score]),
      ).toEqual(archived.map((entry) => [label(entry), entry.hundredths / 100]))
    },
  )

  it.prop([runs])(
    "reads each run's effort and fallback policy apart from its name, and its cost as footnoted",
    (published) => {
      const provider = new AutomationBenchProvider()
      const payload = provider.readModule(`${current(published)};${original(published)}`)
      const editions = [provider.toMetricRows(payload), payload.editions?.archives[0]?.rows ?? []]

      for (const rows of editions) {
        expect(rows).toHaveLength(published.length)
        rows.forEach((row, index) => {
          const entry = published[index]
          expect(row).toMatchObject({
            sourceModelId: entry.model[1],
            mode: entry.effort?.[1] ?? "unknown",
            level: entry.effort?.[2] ?? "unknown",
            metrics: { costPerTask: expectedCost(entry) },
          })
          expect(row.configuration).toBe(entry.policy)
          expect(row.configurationKnown).toBe(entry.effort ? undefined : false)
          expect(row.measurements?.score?.detail ?? "").toMatch(
            entry.cost == null
              ? /not reported/
              : {
                  "": /^API[^;]*(; default fallbacks)?(; Initial launch-version results)?$/,
                  "*": /list pricing/,
                  "†": /Dedicated deployment/,
                  "‡": /cached-token/,
                }[entry.marker],
          )
          expect(row.measurements?.score?.detail?.endsWith("launch-version results")).toBe(
            entry.mark === "§",
          )
        })
      }
    },
  )

  it.prop([runs, fc.nat()])(
    "keeps a run that fell back to another model apart, without that model's partial cost",
    (published, at) => {
      const fallback = { ...published[at % published.length], effort: undefined, policy: undefined }
      const fell = `${fallback.model[0]} (with Opus 5 Fallback)`
      const module = `${current(published)};${original(published).replace(
        /\]\],qe/,
        `],[99,\`${fell}\`,\`31.4%\`,\`${costCell(fallback)}\`]],qe`,
      )}`
      const payload = new AutomationBenchProvider().readModule(module)
      const row = payload.editions?.archives[0]?.rows.find((candidate) => candidate.rawId === fell)

      expect(row).toMatchObject({
        sourceModelId: `${fallback.model[1]}-with-opus-5-fallback`,
        configuration: "with Opus 5 Fallback",
        metrics: { score: 31.4, costPerTask: null },
        metadata: { name: fell },
      })
    },
  )

  it.prop([
    runs,
    fc.array(fc.nat(), { minLength: 1, maxLength: 4 }),
    fc.constantFrom("101%", "n/a", "12"),
  ])(
    "drops a run whose pass^5 isn't a percentage in range, and keeps the rest",
    (published, malformedAt, malformed) => {
      const broken = new Set(malformedAt.map((index) => index % published.length))
      const passHats = published.map((entry, index) =>
        broken.has(index) ? malformed : `${entry.passHat}%`,
      )
      const module = `${current(published, "1.5.3", 5, passHats)};${original(published)}`
      const provider = new AutomationBenchProvider()
      if (!priced(published.filter((_, index) => !broken.has(index)))) {
        expect(() => provider.readModule(module)).toThrow(/no parseable rows|no valid measurements/)
        return
      }
      const payload = provider.readModule(module)

      expect(payload.dropped.map((dropped) => dropped.id)).toEqual(
        published.filter((_, index) => broken.has(index)).map(label),
      )
      expect(payload.rows.map((row) => row.label)).toEqual(
        published.filter((_, index) => !broken.has(index)).map(label),
      )
    },
  )

  it.prop([runs, fc.integer({ min: 1, max: 9 }).filter((trials) => trials !== 5)])(
    "refuses a board scored on another number of runs, or a module without its table",
    (published, trials) => {
      const provider = new AutomationBenchProvider()
      expect(() =>
        provider.readModule(`${current(published, "1.5.3", trials)};${original(published)}`),
      ).toThrow(/schema/)
      expect(() => provider.readModule(original(published))).toThrow(/schema/)
      expect(() => provider.readModule("globalThis.sideEffect = true")).toThrow(/schema/)
    },
  )

  it.prop([runs, runs])(
    "keeps the stored 1.0.6 archive once Zapier stops publishing its table, and needs one at first",
    (published, archived) => {
      const provider = new AutomationBenchProvider()
      const first = provider.readModule(`${current(published)};${original(archived)}`)
      const later = provider.readModule(current(published), first)

      expect(later.editions?.archives).toEqual(first.editions?.archives)
      expect(() => provider.readModule(current(published))).toThrow(/1\.0\.6 table/)
    },
  )

  it.prop([runs, fc.constantFrom("1.6.0", "2.0.0")])(
    "keeps serving 1.5 and asks for an adapter change when Zapier moves to another series",
    (published, version) => {
      const provider = new AutomationBenchProvider()
      const served = provider.readModule(`${current(published)};${original(published)}`)
      const moved = `${current(published.slice(0, 1), version)};${original(published)}`
      const next = provider.readModule(moved, served)

      expect(next.rows).toEqual(served.rows)
      expect(next.editions).toMatchObject({
        current: { version: "1.5.3" },
        candidate: { version, reason: "adapter" },
      })
      expect(() => provider.readModule(moved)).toThrow(/adapter change/)
    },
  )
})
