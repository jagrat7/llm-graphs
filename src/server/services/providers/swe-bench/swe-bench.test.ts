import { describe, expect } from "vitest"
import { fc, it } from "@fast-check/vitest"
import { SWEBenchProvider, parseSWEBenchFeed } from "./swe-bench"

const TASKS = 500

/** Model tags as SWE-bench writes them, and the model each names however it's spelled. */
const MODELS = [
  ["gpt-5-2", "gpt-5-2"],
  ["gpt-5.2", "gpt-5-2"],
  ["claude-4-5-opus", "claude-4-5-opus"],
  ["kimi-k2.5", "kimi-k2-5"],
  ["gemini-3-pro", "gemini-3-pro"],
] as const

const EFFORTS = [
  [null, "unknown", "unknown"],
  ["high", "on", "high"],
  ["low", "on", "low"],
  ["none", "off", "unknown"],
] as const

const run = fc.record({
  model: fc.constantFrom(...MODELS),
  effort: fc.constantFrom(...EFFORTS),
  resolved: fc.integer({ min: 0, max: 1000 }),
  day: fc.integer({ min: 1, max: 28 }),
})
type Run = typeof run extends fc.Arbitrary<infer T> ? T : never

function folder({ model, effort, day }: Run) {
  return `202602${String(day).padStart(2, "0")}_mini-v2.0.0_${model[0]}-${effort[0] ?? "default"}`
}

/** One run as the feed lists it; given task costs, with totals that agree with them. */
function published(entry: Run, cents: ReadonlyArray<number> = []) {
  const total = cents.reduce((sum, cost) => sum + cost, 0) / 100
  return {
    folder: folder(entry),
    name: `${entry.model[0]} (${entry.effort[0]})`,
    model_display: entry.model[0],
    model_org: "Lab",
    date: `2026-02-${String(entry.day).padStart(2, "0")}`,
    agent: "mini-SWE-agent",
    checked: true,
    "mini-swe-agent_version": "2.0.0",
    tags: [`Model: ${entry.model[0]}`, "System: Attempts - 1"],
    reasoning_effort: entry.effort[0],
    resolved: entry.resolved / 10,
    instance_cost: cents.length ? total / TASKS : null,
    cost: cents.length ? total : null,
    per_instance_details: Object.fromEntries(
      cents.map((cost, index) => [`issue-${index}`, { cost: cost / 100 }]),
    ),
  }
}

function feed(rows: Array<unknown>) {
  return { leaderboards: [{ name: "Verified", results: rows }] }
}

/** Two runs of one model at one effort, however the tag spells the model. */
function sameRun(left: Run, right: Run) {
  return left.model[1] === right.model[1] && left.effort[0] === right.effort[0]
}

const runs = fc.uniqueArray(run, { minLength: 1, maxLength: 8, selector: folder })
/** Every task's cost in cents: most at one price, a few outliers. */
const taskCents = fc
  .record({
    usual: fc.integer({ min: 0, max: 400 }),
    outliers: fc.array(fc.tuple(fc.nat(TASKS - 1), fc.integer({ min: 0, max: 5_000 })), {
      maxLength: 5,
    }),
  })
  .map(({ usual, outliers }) => {
    const cents = Array<number>(TASKS).fill(usual)
    for (const [index, cost] of outliers) cents[index] = cost
    return cents
  })

describe("SWE-bench Verified feed", () => {
  it.prop([runs])(
    "reads each pinned run's score and effort, and names a rerun of one model and effort by its folder",
    (entries) => {
      const provider = new SWEBenchProvider()
      const payload = parseSWEBenchFeed(feed(entries.map((entry) => published(entry))))
      const rows = provider.toMetricRows(payload)
      expect(payload.dropped).toEqual([])
      expect(payload.rows.every((row) => !("per_instance_details" in row))).toBe(true)
      rows.forEach((row, index) => {
        const entry = entries[index]
        const rerun = entries.some((other, at) => at !== index && sameRun(other, entry))
        expect(row).toMatchObject({
          sourceModelId: entry.model[0],
          rawId: folder(entry),
          mode: entry.effort[1],
          level: entry.effort[2],
          metrics: { score: entry.resolved / 10, costPerTask: null },
        })
        // The agent is the harness, so only a rerun of a model and effort needs a configuration.
        expect(row.configuration).toBe(rerun ? folder(entry) : undefined)
        expect(row.configurationKnown).toBe(entry.effort[1] === "unknown" ? false : undefined)
      })
    },
  )

  it.prop([run, taskCents], { numRuns: 30 })(
    "shows the published task cost when all 500 task costs agree with both totals",
    (entry, cents) => {
      fc.pre(cents.some((cost) => cost > 0))
      const [row] = new SWEBenchProvider().toMetricRows(
        parseSWEBenchFeed(feed([published(entry, cents)])),
      )

      expect(row.metrics.costPerTask).toBeCloseTo(
        cents.reduce((sum, cost) => sum + cost, 0) / 100 / TASKS,
      )
    },
  )

  it.prop(
    [
      run,
      taskCents,
      fc.constantFrom(
        "a task left out, with totals that agree",
        "a negative task cost",
        "a task cost unreadable",
        "the total off",
        "the average off",
        "no average",
        "a warning",
      ),
    ],
    { numRuns: 30 },
  )(
    "keeps the score but not the cost when spending isn't fully covered and consistent",
    (entry, cents, flaw) => {
      fc.pre(cents.some((cost) => cost > 0))
      const row = published(
        entry,
        flaw === "a task left out, with totals that agree" ? cents.slice(1) : cents,
      )
      const details = { ...row.per_instance_details }
      if (flaw === "a negative task cost") details["issue-0"] = { cost: -1 }
      if (flaw === "a task cost unreadable") Reflect.set(details, "issue-0", { cost: "n/a" })
      const flawed = {
        ...row,
        per_instance_details: details,
        ...(flaw === "the total off" ? { cost: row.cost! + 1 } : {}),
        ...(flaw === "the average off" ? { instance_cost: row.instance_cost! + 0.01 } : {}),
        ...(flaw === "no average" ? { instance_cost: 0 } : {}),
        ...(flaw === "a warning" ? { warning: "Incomplete run" } : {}),
      }
      const [result] = new SWEBenchProvider().toMetricRows(parseSWEBenchFeed(feed([flawed])))

      expect(result.metrics).toEqual({ score: entry.resolved / 10, costPerTask: null })
    },
  )

  it.prop([runs, fc.constantFrom({ agent: "Other" }, { "mini-swe-agent_version": "1.17.2" })])(
    "reads only runs of the pinned agent and version, and records a malformed score",
    (entries, otherAgent) => {
      const rows = entries.map((entry) => published(entry))
      const payload = parseSWEBenchFeed(
        feed([
          ...rows.map((row) => ({ ...row, folder: `other-${row.folder}`, ...otherAgent })),
          ...rows,
          { ...rows[0], folder: "bad", resolved: 101 },
        ]),
      )

      expect(payload.rows.map((row) => row.folder)).toEqual(entries.map(folder))
      expect(payload.dropped.map((row) => row.id)).toEqual(["bad"])
    },
  )

  it.prop([runs, fc.nat(), fc.boolean()])(
    "refuses a run listed twice, even when one copy's score is malformed",
    (entries, at, malformed) => {
      const rows = entries.map((entry) => published(entry))
      const twice = rows[at % rows.length]

      expect(() =>
        parseSWEBenchFeed(feed([...rows, malformed ? { ...twice, resolved: "n/a" } : twice])),
      ).toThrow(/duplicate/)
    },
  )

  it.prop([runs])("refuses a feed without exactly one Verified board", (entries) => {
    const [board] = feed(entries.map((entry) => published(entry))).leaderboards

    expect(() => parseSWEBenchFeed({ leaderboards: [] })).toThrow(/missing/)
    expect(() => parseSWEBenchFeed({ leaderboards: [board, board] })).toThrow(/duplicated/)
    expect(() =>
      parseSWEBenchFeed(
        feed(entries.map((entry) => ({ ...published(entry), "mini-swe-agent_version": "3.0.0" }))),
      ),
    ).toThrow(/no parseable/)
  })
})
