import { expect, it } from "vitest"
import { aggregateModels } from "../../model-aggregator/derive"
import { allFixtureInputs } from "../../model-aggregator/fixture-inputs"
import higgsfieldImageFixture from "../../model-aggregator/fixtures/higgsfield-arena-image.json"
import {
  HIGGSFIELD_ARENA_TEXT,
  HIGGSFIELD_ARENA_VIDEO,
  HiggsfieldArenaProvider,
  parseHiggsfieldArena,
} from "./higgsfield-arena"

const model = (overrides: Record<string, unknown>) => ({
  id: "1",
  name: "Seedream 5.5",
  provider: "bytedance",
  rank: 1,
  released_on: "2026-11-09",
  win_rate: 0.6164,
  rating: 1102.2,
  ci_low: 1052.1,
  ci_high: 1143.4,
  votes: 440,
  hidden: false,
  credits_per_generation: 1.5,
  ...overrides,
})

const board = (models: Array<unknown>) => ({ updated_at: "2026-12-06T22:45:32Z", models })

it("reads each image model's rating, interval and votes, leaving out hidden models", () => {
  const payload = parseHiggsfieldArena(
    board([
      model({}),
      model({ id: "2", name: "Secret", hidden: true }),
      model({ id: "3", name: "Broken", rating: "high" }),
    ]),
  )
  const rows = new HiggsfieldArenaProvider().toMetricRows(payload)

  expect(payload.dropped.map((row) => row.id)).toEqual(["3"])
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({
    sourceModelId: "Seedream 5.5",
    mode: "off",
    level: "default",
    metrics: { score: 1102.2, votes: 440 },
    metadata: { creator: "ByteDance", releaseDate: "2026-11-09" },
  })
  expect(rows[0].measurements?.score).toMatchObject({
    interval: { low: 1052.1, high: 1143.4 },
    detail: "Higgsfield Arena Image · 440 votes · 61.6% won · rank 1",
  })
})

it("credits no one for a model the video board names without a lab", () => {
  const provider = new HiggsfieldArenaProvider(HIGGSFIELD_ARENA_VIDEO)
  const [row] = provider.toMetricRows(
    parseHiggsfieldArena(board([model({ name: "Black Falcon", provider: "", released_on: null })])),
  )

  expect(row.metadata).toEqual({ name: "Black Falcon", creator: null, releaseDate: null })
  expect(provider.cacheKey).toBe("llm-scores:source:higgsfieldArena:video:v1")
})

it("names Claude models in full and leaves text models' effort unknown", () => {
  const [opus, gpt] = new HiggsfieldArenaProvider(HIGGSFIELD_ARENA_TEXT).toMetricRows(
    parseHiggsfieldArena(
      board([
        model({ name: "Opus 5.5", provider: "anthropic" }),
        model({ id: "2", name: "GPT-6.2 Astra", provider: "openai" }),
      ]),
    ),
  )

  expect(opus).toMatchObject({
    sourceModelId: "Claude Opus 5.5",
    mode: "unknown",
    level: "unknown",
    configurationKnown: false,
    metadata: { creator: "Anthropic" },
  })
  expect(gpt.sourceModelId).toBe("GPT-6.2 Astra")
})

it("joins Nano Banana Pro with the other arenas under its official name", () => {
  const nanoBananaPro = higgsfieldImageFixture.payload.rows.find(
    (row) => row.name === "Nano Banana Pro",
  )
  const { snapshot } = aggregateModels(allFixtureInputs())
  const entryId = snapshot.variants.higgsfieldArenaImage.find(
    (variant) => variant.metrics.score === nanoBananaPro?.rating,
  )?.entryId

  expect(entryId).toBe("gemini-3-pro-image")
  expect(snapshot.variants.artificialAnalysisImage.map((variant) => variant.entryId)).toContain(
    entryId,
  )
})
