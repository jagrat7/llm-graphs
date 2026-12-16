import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"
import terminalFixture from "../../model-aggregator/fixtures/terminal-bench.json"
import { TerminalBenchProvider } from "../terminal-bench/terminal-bench"

const DATASET = "753d0cbf-a35c-4f27-8f78-c25a843f1c69"
const row = terminalFixture.payload.rows[0]

// Regression: c3ede38, Grok 4.7's costs cover 324 of 330 trials though both counts say 330.
it("keeps the known incomplete Terminal-Bench run's cost unavailable without coverage wording", () => {
  const terminal = new TerminalBenchProvider()
  const relabeled = {
    ...row,
    id: "9abda9c8-a980-4850-99d8-3acec5001beb",
    metrics: { ...row.metrics, display_cost: "$3k", display_total_cost_usd: "$3,267.18" },
  }

  expect(terminal.readMetrics(relabeled)).toEqual({
    ...terminal.readMetrics(row),
    costPerTask: null,
  })
})

const trials = fc.integer({ min: 1, max: 1_000 })
const costLabel = fc.oneof(
  fc.constantFrom("$3k", "$3,267.18", "", "$3k (partial)", "incomplete", "missing trials"),
  fc
    .tuple(fc.nat(1_000), fc.nat(1_000), fc.constantFrom("", " ", "  "))
    .map(([done, total, gap]) => `$3k (${done}${gap}/${gap}${total})`),
)

it.prop({
  outer: trials,
  inner: fc.option(trials),
  total: fc.option(fc.double({ min: 0, max: 1e5, noNaN: true })),
  label: costLabel,
  totalLabel: costLabel,
})(
  "prices a run per trial only when its trial counts and cost labels agree, never touching its score",
  ({ outer, inner, total, label, totalLabel }) => {
    const metrics = new TerminalBenchProvider().readMetrics({
      ...row,
      n_trials: outer,
      metrics: {
        ...row.metrics,
        n_trials: inner,
        total_cost_usd: total,
        display_cost: label,
        display_total_cost_usd: totalLabel,
      },
    })
    const labels = `${label} ${totalLabel}`
    const clean = !/partial|incomplete|missing|\//.test(labels)

    expect(metrics.score).toBe(row.metrics.accuracy)
    expect(metrics.durationSeconds).toBe(row.metrics.avg_trial_duration_sec)
    if (metrics.costPerTask != null) expect(metrics.costPerTask).toBe(total! / outer)
    if (inner !== outer || total == null || /partial|incomplete|missing/i.test(labels))
      expect(metrics.costPerTask).toBeNull()
    if ([...labels.matchAll(/(\d+) *\/ *(\d+)/g)].some(([, done, all]) => done !== all))
      expect(metrics.costPerTask).toBeNull()
    if (clean && inner === outer && total != null) expect(metrics.costPerTask).toBe(total / outer)
  },
)

const leaderboard = {
  id: row.leaderboard_id,
  package: "terminal-bench/terminal-bench",
  name: "4-1-0",
  dataset_version_ids: [DATASET],
}

it.prop([
  fc.array(fc.constantFrom("display", "hidden", "draft"), { minLength: 1, maxLength: 6 }),
  fc.array(fc.boolean(), { minLength: 6, maxLength: 6 }),
])("keeps only the displayed rows of its own leaderboard", (statuses, foreign) => {
  const rows = statuses.map((status, index) => ({
    ...row,
    id: `run-${index}`,
    status,
    ...(foreign[index] ? { leaderboard_id: "another-board" } : {}),
  }))
  const kept = rows.filter((candidate, index) => candidate.status === "display" && !foreign[index])
  const parse = () => new TerminalBenchProvider().parsePayload({ leaderboard, rows })

  if (kept.length === 0) expect(parse).toThrow(/no parseable rows/)
  else expect(parse().rows.map((parsed) => parsed.id)).toEqual(kept.map(({ id }) => id))
})

it.prop([
  fc.oneof(
    fc.record({ name: fc.string().filter((name) => name !== "4-1-0") }),
    fc.record({ package: fc.string().filter((name) => name !== leaderboard.package) }),
    fc.record({
      dataset_version_ids: fc
        .array(fc.uuid(), { maxLength: 3 })
        .filter((ids) => !ids.includes(DATASET)),
    }),
  ),
])("refuses another benchmark, release, or a board that no longer lists its dataset", (change) => {
  expect(() =>
    new TerminalBenchProvider().parsePayload({
      leaderboard: { ...leaderboard, ...change },
      rows: [row],
    }),
  ).toThrow()
})

// Regression: on 2026-12-14 the 4.1 board began listing dataset 4.1.1 beside 4.1.0 and stopped refreshing.
it.prop([fc.array(fc.uuid(), { maxLength: 3 }), fc.nat()])(
  "reads a board that ranks other revisions of its dataset beside the pinned one",
  (others, at) => {
    const ids = others.toSpliced(at % (others.length + 1), 0, DATASET)
    const parsed = new TerminalBenchProvider().parsePayload({
      leaderboard: { ...leaderboard, dataset_version_ids: ids },
      rows: [row],
    })

    expect(parsed.rows.map(({ id }) => id)).toEqual([row.id])
  },
)
