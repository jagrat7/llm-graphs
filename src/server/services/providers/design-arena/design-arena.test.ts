import { expect, it } from "vitest"
import {
  DESIGN_ARENA_TTS,
  DESIGN_ARENA_VIDEO,
  DesignArenaProvider,
  designArenaModel,
  parseDesignArenaPage,
} from "./design-arena"

const BOARD = {
  arenaType: "models",
  category: "image",
  data: [
    {
      modelId: "gpt-image-2.5-sunburst",
      battles: 14799,
      winRate: 71.8,
      elo: 1451,
      btStdErr: null,
      avgGenerationTimeMs: 25553,
      avgCostUsd: 0.053,
    },
    {
      modelId: "rowan",
      battles: 2892,
      winRate: 70.7,
      elo: 1445,
      btStdErr: 4,
      avgGenerationTimeMs: 67182,
      avgCostUsd: null,
    },
    { modelId: "p-image-ideogram-low", battles: 900, winRate: 40, elo: 1100 },
    { modelId: "gemini-2.5-flash-image", battles: 5000, winRate: 55, elo: 1221 },
    { modelId: "gemini-2.0-preview", battles: 1687, winRate: 41.1, elo: 1093 },
    { modelId: "negative", battles: 10, winRate: 50, elo: -3 },
    { modelId: "unlisted", battles: 10, winRate: 50, elo: 1000 },
    { modelId: "malformed", battles: 10, winRate: 50, elo: 1000 },
  ],
  metadata: { lastUpdateTime: "2026-11-25T08:16:54.495744+00:00" },
}
const REGISTRY = {
  models: {
    "gpt-image-2.5-sunburst": { displayName: "GPT-Image-2.5 Sunburst", provider: "openai" },
    rowan: {
      displayName: "GPT Image 2.6 Sunburst (quality: max, complexity: high)",
      provider: "openai",
    },
    "p-image-ideogram-low": { displayName: "p-image-ideogram (very_low)", provider: "prunaai" },
    "gemini-2.5-flash-image": {
      displayName: "Gemini 2.5 Flash Image (Nano Banana)",
      provider: "google",
    },
    "gemini-2.0-preview": {
      displayName: "Gemini 2.0 Flash Image Gen (Preview)",
      provider: "google",
    },
    negative: { displayName: "Negative", provider: null },
    malformed: { displayName: 42 },
  },
}

const VIDEO_BOARD = {
  arenaType: "models",
  category: "video",
  data: [
    {
      modelId: "kling-v4",
      battles: 2241,
      winRate: 61.2,
      elo: 1319,
      btStdErr: null,
      avgGenerationTimeMs: 268955,
      avgCostUsd: 1.175004,
    },
    { modelId: "fig", battles: 22126, winRate: 58, elo: 1317, avgGenerationTimeMs: 4668 },
  ],
  metadata: { lastUpdateTime: "2026-11-30T12:18:48.103252+00:00" },
}
const VIDEO_REGISTRY = {
  models: {
    "kling-v4": { displayName: "Kling 4.0", provider: "klingai" },
    fig: { displayName: "MiniMax H3 Max", provider: "fal" },
  },
}

/** The page's flight data, split across script chunks the way Next.js streams it. */
function page(boards: Array<unknown> = [BOARD], registry: unknown = REGISTRY) {
  const flight = `1f:${JSON.stringify({ boards, subcategoryBoards: [], registry })}\n`
  const half = Math.floor(flight.length / 2)
  return [flight.slice(0, half), flight.slice(half)]
    .map((chunk) => `<script>self.__next_f.push(${JSON.stringify([1, chunk])})</script>`)
    .join("")
}

it("reads each image model's rating, cost, time and votes, apart from its settings and nickname", () => {
  const payload = parseDesignArenaPage(page())
  const rows = new DesignArenaProvider().toMetricRows(payload)

  expect(payload.dropped.map((row) => row.id)).toEqual(["negative", "unlisted", "malformed"])
  expect(rows.map((row) => [row.sourceModelId, row.configuration, row.metrics])).toEqual([
    [
      "GPT-Image-2.5 Sunburst",
      undefined,
      { score: 1451, costPerTask: 0.053, durationSeconds: 25.553, votes: 14799 },
    ],
    [
      "GPT Image 2.6 Sunburst",
      "quality max, complexity high",
      { score: 1445, costPerTask: null, durationSeconds: 67.182, votes: 2892 },
    ],
    ["p-image-ideogram", "quality very low", expect.objectContaining({ score: 1100 })],
    ["Gemini 2.5 Flash Image", undefined, expect.objectContaining({ score: 1221 })],
    ["Gemini 2.0 Flash Image Gen Preview", undefined, expect.objectContaining({ score: 1093 })],
  ])
  expect(rows[0]).toMatchObject({ mode: "off", level: "default", metadata: { creator: "OpenAI" } })
  expect(rows[1].measurements?.score?.interval).toEqual({ low: 1441, high: 1449 })
})

it("fails when the page no longer carries the image board", () => {
  expect(() => parseDesignArenaPage("<html></html>")).toThrow("DesignArena image board missing")
})

it("reads the video board, labelling cost and time per video and leaving hosts uncredited", () => {
  const provider = new DesignArenaProvider(DESIGN_ARENA_VIDEO)
  const payload = parseDesignArenaPage(page([BOARD, VIDEO_BOARD], VIDEO_REGISTRY), "video")
  const rows = provider.toMetricRows(payload)

  expect(rows.map((row) => [row.sourceModelId, row.metadata?.creator, row.metrics])).toEqual([
    [
      "Kling 4.0",
      "Kling",
      { score: 1319, costPerTask: 1.175004, durationSeconds: 268.955, votes: 2241 },
    ],
    [
      "MiniMax H3 Max",
      null,
      { score: 1317, costPerTask: null, durationSeconds: 4.668, votes: 22126 },
    ],
  ])
  expect(provider.metrics.costPerTask?.presentation?.unit).toBe("$/video")
  expect(provider.cacheKey).toBe("llm-scores:source:designArena:video:v1")
  expect(provider.href).toBe("https://www.designarena.ai/leaderboard?section=video&board=video")
})

it("keeps a video's tier in its name and its resolution or preset as settings", () => {
  expect(designArenaModel("MiniMax Hailuo-2.3 (Pro)")).toEqual({
    name: "MiniMax Hailuo-2.3 Pro",
    configuration: null,
  })
  expect(designArenaModel("P-Video (720p)")).toEqual({ name: "P-Video", configuration: "720p" })
  expect(designArenaModel("P-Video-2-Pro (Speed)")).toEqual({
    name: "P-Video-2-Pro",
    configuration: "speed",
  })
  expect(designArenaModel("HeyGen Video 1.0 (1080p, Ultraquality)")).toEqual({
    name: "HeyGen Video 1.0",
    configuration: "1080p, ultraquality",
  })
  expect(designArenaModel("Kling O3 (Omni)")).toEqual({ name: "Kling O3", configuration: null })
})

it("reads a board that prices nothing without offering a cost axis", () => {
  const tts = {
    ...BOARD,
    category: "tts",
    data: BOARD.data.map((row) => ({ ...row, avgCostUsd: null })),
  }
  const provider = new DesignArenaProvider(DESIGN_ARENA_TTS)
  const payload = parseDesignArenaPage(page([BOARD, tts]), "tts")

  expect(provider.metrics.costPerTask).toBeUndefined()
  expect(() => provider.validatePayload(payload)).not.toThrow()
  expect(provider.toMetricRows(payload)[0].metrics).toEqual({
    score: 1451,
    durationSeconds: 25.553,
    votes: 14799,
  })
  expect(provider.metrics.durationSeconds?.presentation?.label).toBe("Time per clip")
})
