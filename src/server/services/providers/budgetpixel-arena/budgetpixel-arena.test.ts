import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"
import {
  BudgetPixelArenaProvider,
  budgetPixelModelName,
  parseBudgetPixelArena,
} from "./budgetpixel-arena"

const CREATORS: Record<string, string | null> = {
  Midjourney: "Midjourney",
  Kuaishou: "Kling",
  "": null,
  " ": null,
}

const model = fc.record({
  model_name: fc.stringMatching(/^[a-z0-9.-]{1,12}$/),
  kind: fc.constantFrom("ranked", "ranked", "ranked", "collecting", "invalid"),
  display_name: fc.constantFrom("Midjourney V8.2", "Ideogram v4.5", "Seedream 5.5", "Black Falcon"),
  maker: fc.constantFrom("Midjourney", "Kuaishou", "", " "),
  released_at: fc.option(fc.constantFrom("2026-07-24T00:00:00Z", "2025-01-31T00:00:00Z"), {
    nil: null,
  }),
  elo: fc.integer({ min: 1, max: 200_000 }).map((value) => value / 100),
  ci: fc.option(fc.tuple(fc.integer({ min: 0, max: 2000 }), fc.integer({ min: 0, max: 2000 })), {
    nil: null,
  }),
  votes: fc.integer({ min: 0, max: 100_000 }),
  win_rate: fc.integer({ min: 0, max: 10_000 }).map((value) => value / 10_000),
  rank: fc.integer({ min: 1, max: 200 }),
  median_ms: fc.option(fc.integer({ min: 1, max: 600_000 }), { nil: null }),
})

it.prop({
  models: fc.uniqueArray(model, {
    selector: (entry) => entry.model_name,
    minLength: 1,
    maxLength: 8,
  }),
})(
  "reads each ranked model's rating, interval, time and votes, leaves unranked ones out and records malformed ones as dropped",
  ({ models }) => {
    const computedAt = "2026-12-10T00:07:56.83808Z"
    const body = {
      category: "overall",
      rows: models.map(({ kind, ci, rank, ...entry }) => ({
        ...entry,
        rank: kind === "collecting" ? null : rank,
        status: kind === "collecting" ? "collecting" : "ranked",
        ci_low: ci?.[0] ?? null,
        ci_high: ci?.[1] ?? null,
        computed_at: computedAt,
        ...(kind === "invalid" ? { elo: "high" } : {}),
      })),
    }
    if (models.every((entry) => entry.kind === "invalid")) {
      expect(() => parseBudgetPixelArena(body)).toThrow("no parseable rows")
      return
    }
    const payload = parseBudgetPixelArena(body)
    const rows = new BudgetPixelArenaProvider().toMetricRows(payload)
    const ranked = models.filter((entry) => entry.kind === "ranked")

    expect(payload.dropped.map((row) => row.id)).toEqual(
      models.filter((entry) => entry.kind === "invalid").map((entry) => entry.model_name),
    )
    expect(rows.map((row) => row.rawId)).toEqual(ranked.map((entry) => entry.model_name))
    rows.forEach((row, index) => {
      const entry = ranked[index]
      expect(row).toMatchObject({
        sourceModelId: budgetPixelModelName(entry.display_name),
        mode: "off",
        level: "default",
        metrics: {
          score: entry.elo,
          votes: entry.votes,
          durationSeconds: entry.median_ms == null ? null : entry.median_ms / 1000,
        },
        metadata: {
          creator: CREATORS[entry.maker],
          releaseDate: entry.released_at?.slice(0, 10) ?? null,
        },
      })
      expect(row.measurements?.score?.updatedAt).toBe(computedAt)
      expect(row.measurements?.score?.interval).toEqual(
        entry.ci != null && entry.ci[0] <= entry.ci[1]
          ? { low: entry.ci[0], high: entry.ci[1] }
          : undefined,
      )
    })
  },
)

it.prop({ version: fc.stringMatching(/^\d{1,2}(?:\.\d)?$/), v: fc.constantFrom("v", "V") })(
  "drops the v from Ideogram's version, as the other arenas name it",
  ({ version, v }) => {
    expect(budgetPixelModelName(`Ideogram ${v}${version}`)).toBe(`Ideogram ${version}`)
    expect(budgetPixelModelName(`Midjourney ${v}${version}`)).toBe(`Midjourney ${v}${version}`)
  },
)
