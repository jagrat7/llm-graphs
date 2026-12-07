import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"
import { aggregateModels } from "../../model-aggregator/derive"
import { fixtures } from "../../model-aggregator/fixture-inputs"
import { catalogInput, metricSourceInput } from "../../model-aggregator/inputs"
import { ProvidersService } from ".."
import higgsfieldImageFixture from "../../model-aggregator/fixtures/higgsfield-arena-image.json"
import {
  HIGGSFIELD_ARENA_IMAGE,
  HIGGSFIELD_ARENA_TEXT,
  HIGGSFIELD_ARENA_VIDEO,
  HiggsfieldArenaProvider,
  higgsfieldModelName,
  parseHiggsfieldArena,
} from "./higgsfield-arena"

const CREATORS: Record<string, string | null> = {
  anthropic: "Anthropic",
  bytedance: "ByteDance",
  "": null,
  " ": null,
  "acme-lab": "acme-lab",
}

const model = fc.record({
  id: fc.stringMatching(/^\d{1,4}$/),
  kind: fc.constantFrom("valid", "valid", "valid", "hidden", "invalid"),
  name: fc.constantFrom("Seedream 5.5", "Opus 5.5", "GPT-6.2 Astra", "Black Falcon"),
  provider: fc.constantFrom("anthropic", "bytedance", "", " ", "acme-lab"),
  rank: fc.option(fc.integer({ min: 1, max: 200 }), { nil: null }),
  released_on: fc.option(fc.constantFrom("2026-11-09", "2025-01-31"), { nil: null }),
  win_rate: fc.integer({ min: 0, max: 10_000 }).map((value) => value / 10_000),
  rating: fc.integer({ min: 1, max: 200_000 }).map((value) => value / 100),
  ci: fc.option(fc.tuple(fc.integer({ min: 0, max: 2000 }), fc.integer({ min: 0, max: 2000 })), {
    nil: null,
  }),
  votes: fc.integer({ min: 1, max: 100_000 }),
})

it.prop({
  board: fc.constantFrom(HIGGSFIELD_ARENA_IMAGE, HIGGSFIELD_ARENA_VIDEO, HIGGSFIELD_ARENA_TEXT),
  models: fc.uniqueArray(model, { selector: (entry) => entry.id, minLength: 1, maxLength: 8 }),
})(
  "reads each shown model's rating, interval and votes, and records malformed ones as dropped",
  ({ board, models }) => {
    const body = {
      updated_at: "2026-12-06T22:45:32Z",
      models: models.map(({ kind, ci, ...entry }) => ({
        ...entry,
        hidden: kind === "hidden",
        ci_low: ci?.[0] ?? null,
        ci_high: ci?.[1] ?? null,
        ...(kind === "invalid" ? { rating: "high" } : {}),
      })),
    }
    if (models.every((entry) => entry.kind === "invalid")) {
      expect(() => parseHiggsfieldArena(body)).toThrow("no parseable rows")
      return
    }
    const payload = parseHiggsfieldArena(body)
    const rows = new HiggsfieldArenaProvider(board).toMetricRows(payload)
    const shown = models.filter((entry) => entry.kind === "valid")

    expect(payload.dropped.map((row) => row.id)).toEqual(
      models.filter((entry) => entry.kind === "invalid").map((entry) => entry.id),
    )
    expect(rows.map((row) => row.rawId)).toEqual(shown.map((entry) => entry.id))
    rows.forEach((row, index) => {
      const entry = shown[index]
      const provider = entry.provider.trim() || null
      expect(row).toMatchObject({
        sourceModelId: higgsfieldModelName(entry.name, provider),
        ...(board.reasons
          ? { mode: "unknown", level: "unknown", configurationKnown: false }
          : { mode: "off", level: "default" }),
        metrics: { score: entry.rating, votes: entry.votes },
        metadata: { creator: CREATORS[entry.provider], releaseDate: entry.released_on },
      })
      expect(row.measurements?.score?.updatedAt).toBe(body.updated_at)
      expect(row.measurements?.score?.interval).toEqual(
        entry.ci != null && entry.ci[0] <= entry.ci[1]
          ? { low: entry.ci[0], high: entry.ci[1] }
          : undefined,
      )
    })
  },
)

it.prop({
  family: fc.constantFrom("Opus", "sonnet", "HAIKU", "Fable"),
  rest: fc.stringMatching(/^(?: [\w.]{1,6}){0,2}$/),
  provider: fc.constantFrom("anthropic", "openai", null),
})("names Claude models in full only when Anthropic is the lab", ({ family, rest, provider }) => {
  const name = `${family}${rest}`

  expect(higgsfieldModelName(name, provider)).toBe(
    provider === "anthropic" ? `Claude ${name}` : name,
  )
  expect(higgsfieldModelName(`Claude ${name}`, provider)).toBe(`Claude ${name}`)
})

// Regression: 13402df, Higgsfield's nickname split Nano Banana Pro from Gemini 3 Pro Image.
it("joins Nano Banana Pro with the other arenas under its official name", () => {
  const nanoBananaPro = higgsfieldImageFixture.payload.rows.find(
    (row) => row.name === "Nano Banana Pro",
  )
  const { snapshot } = aggregateModels({
    metricSources: [
      metricSourceInput(
        ProvidersService.metricSources.higgsfieldArenaImage,
        fixtures.higgsfieldArenaImage,
      ),
      metricSourceInput(
        ProvidersService.metricSources.artificialAnalysisImage,
        fixtures.artificialAnalysisImage,
      ),
    ],
    catalog: catalogInput(fixtures.modelsDev),
  })
  const entryId = snapshot.variants.higgsfieldArenaImage.find(
    (variant) => variant.metrics.score === nanoBananaPro?.rating,
  )?.entryId

  expect(entryId).toBe("gemini-3-pro-image")
  expect(snapshot.variants.artificialAnalysisImage.map((variant) => variant.entryId)).toContain(
    entryId,
  )
})
