import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"

import { baseline, compareResults } from "./benchmark-activity"
import type { MetricRow } from "./provider.types"

const model = fc.record({
  sourceModelId: fc.string({ minLength: 1 }),
  rawId: fc.string(),
  mode: fc.constant("on" as const),
  level: fc.constant("high"),
  metrics: fc.record({ score: fc.nat(100), votes: fc.nat() }),
  metadata: fc.constant(null),
  effortConflict: fc.constant(null),
})
const rows = fc.array(model, { minLength: 1 })
const initial = baseline("2026-01-01")
const now = "2026-02-01"

it.prop([rows])(
  "ordering, votes, publication stamps and unscored listings never renew a benchmark",
  (before) => {
    const after: Array<MetricRow> = before.toReversed().map((row) => ({
      ...row,
      metrics: { ...row.metrics, votes: row.metrics.votes + 1 },
      measurements: { score: { label: "Rating", updatedAt: now } },
    }))
    after.push({ ...before[0], sourceModelId: "unscored", metrics: { costPerTask: 1 } })
    expect(compareResults(initial, before, after, now)).toEqual(initial)
  },
)

it.prop([rows])("an additional effort changes results without adding a model", (before) => {
  const after = [...before, { ...before[0], level: "low" }]
  expect(compareResults(initial, before, after, now)).toEqual({ ...initial, resultsChangedAt: now })
})
