import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"
import terminalFixture from "../../model-aggregator/fixtures/terminal-bench.json"
import scienceFixture from "../../model-aggregator/fixtures/terminal-bench-science.json"
import { TerminalBenchProvider } from "../terminal-bench/terminal-bench"
import { TerminalBenchScienceProvider } from "../terminal-bench-science/terminal-bench-science"

const DATASET = "1922072f-a433-429a-8929-350d5e1bcf02"
const row = terminalFixture.payload.rows[0]

it("uses actual trial counts and preserves CI versus standard-error semantics", () => {
  const terminal = new TerminalBenchProvider()
  const science = new TerminalBenchScienceProvider()
  const scientific = scienceFixture.payload.rows[0]
  expect(terminal.readMetrics(row)).toEqual({
    score: 58.18,
    costPerTask: 3267.18 / 330,
    durationSeconds: 2796.3,
  })
  expect(science.readMetrics(scientific).costPerTask).toBeCloseTo(23.7974342)
  expect(
    terminal.toMetricRows({ rows: [row], dropped: [] })[0]?.measurements?.score?.detail,
  ).toContain("95% confidence")
  const measurement = science.toMetricRows({ rows: [scientific], dropped: [] })[0]?.measurements
    ?.score
  expect(measurement?.interval).toBeUndefined()
  expect(measurement?.detail).toContain("standard error")
  // The known incomplete run stays refused even if all coverage wording disappears.
  expect(
    terminal.readMetrics({
      ...row,
      id: "84b39f56-fe3c-46c3-919f-3b67b73f9b49",
      metrics: { ...row.metrics, display_cost: "$3k", display_total_cost_usd: "$3,267.18" },
    }).costPerTask,
  ).toBeNull()
  expect(
    terminal.readMetrics({ ...row, metrics: { ...row.metrics, total_cost_usd: 0 } }).costPerTask,
  ).toBe(0)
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
  name: "4-0-0",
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
    fc.record({ name: fc.string().filter((name) => name !== "4-0-0") }),
    fc.record({ package: fc.string().filter((name) => name !== leaderboard.package) }),
    fc.record({
      dataset_version_ids: fc
        .array(fc.oneof(fc.constant(DATASET), fc.uuid()), { maxLength: 3 })
        .filter((ids) => ids.length !== 1 || ids[0] !== DATASET),
    }),
  ),
])("refuses another benchmark, release or dataset", (change) => {
  expect(() =>
    new TerminalBenchProvider().parsePayload({
      leaderboard: { ...leaderboard, ...change },
      rows: [row],
    }),
  ).toThrow()
})
