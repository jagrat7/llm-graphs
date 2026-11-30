import { expect, it } from "vitest"

import imageFixture from "../../model-aggregator/fixtures/aa-text-to-image.json"
import videoFixture from "../../model-aggregator/fixtures/aa-text-to-video.json"
import {
  AA_TEXT_TO_IMAGE,
  AA_TEXT_TO_SPEECH,
  AA_TEXT_TO_VIDEO,
  ArtificialAnalysisArenaProvider,
  parseArtificialAnalysisArena,
} from "./media-arena"

const video = new ArtificialAnalysisArenaProvider(AA_TEXT_TO_VIDEO)
const image = new ArtificialAnalysisArenaProvider(AA_TEXT_TO_IMAGE)

it("reads each model's rating and its 95% interval, and drops a row with no rating", () => {
  const payload = parseArtificialAnalysisArena({
    tier: "free",
    data: [
      {
        id: "a",
        name: "Kling 4.0",
        slug: "kling-4-0",
        model_creator: { id: "c", name: "KlingAI" },
        elo: 1117,
        ci_95: 16,
      },
      {
        id: "b",
        name: "MiniMax H3 Max",
        slug: "minimax-h3-max-oct",
        model_creator: { name: "Fal" },
        elo: 1137,
        ci_95: 0,
      },
      { id: "c", name: "Broken", slug: "broken", elo: null },
    ],
  })
  const rows = video.toMetricRows(payload)

  expect(payload.dropped.map((row) => row.id)).toEqual(["c"])
  expect(rows[0]).toMatchObject({
    sourceModelId: "Kling 4.0",
    rawId: "kling-4-0",
    mode: "off",
    level: "default",
    metrics: { score: 1117 },
    metadata: { creator: "Kling" },
  })
  expect(rows[0].measurements?.score?.interval).toEqual({ low: 1101, high: 1133 })
  // A host isn't the lab, and a zero-width interval isn't drawn.
  expect(rows[1].metadata?.creator).toBeNull()
  expect(rows[1].measurements?.score?.interval).toBeUndefined()
})

it("publishes a rating only, and names the board its cost and time come from", () => {
  expect(Object.keys(video.metrics)).toEqual(["score"])
  expect(video.taskCostsFrom).toBe("designArenaVideo")
  expect(image.taskCostsFrom).toBe("designArena")
  expect(video.href).toBe("https://artificialanalysis.ai/text-to-video/arena")
  expect(video.cacheKey).toBe("llm-scores:source:artificial-analysis:text-to-video:v1")
})

it("keeps a model listed twice apart by the setting in its name", () => {
  const settings = (rows: ReturnType<typeof image.toMetricRows>, name: string) =>
    rows.filter((row) => row.sourceModelId === name).map((row) => row.configuration ?? "")
  const images = image.toMetricRows(imageFixture.payload)
  const videos = video.toMetricRows(videoFixture.payload)

  expect(settings(images, "HunyuanImage 3.0").toSorted()).toEqual(["", "Tencent Cloud", "instruct"])
  expect(settings(images, "Cosmos3-Super-Text2Image").toSorted()).toEqual(["", "agentic"])
  expect(settings(videos, "Runway Gen-4.5")).toEqual(["720p"])
  const keys = images.map((row) => `${row.sourceModelId}/${row.configuration ?? ""}`)
  expect(new Set(keys).size).toBe(keys.length)
})

function arenaRow(name: string, creator: string) {
  return {
    id: name,
    name,
    slug: name.toLowerCase().replaceAll(" ", "-"),
    model_creator: { name: creator },
    elo: 1100,
    ci_95: 10,
  }
}

it("names speech models as the other sources do, and borrows time per clip", () => {
  const speech = new ArtificialAnalysisArenaProvider(AA_TEXT_TO_SPEECH)
  const rows = speech.toMetricRows(
    parseArtificialAnalysisArena({
      data: [
        arenaRow("Sonic 3.6", "Cartesia"),
        arenaRow("Octave 2", "Hume AI"),
        arenaRow("Murf Speech Gen 2", "Murf AI"),
        arenaRow("Gemini 2.5 Pro (Dec 2025)", "Google"),
        arenaRow("Gemini 3.8 Flash TTS", "Google"),
        arenaRow("Eleven v3", "ElevenLabs"),
        arenaRow("Realtime TTS-2", "Inworld"),
      ],
    }),
  )

  expect(rows.map((entry) => [entry.sourceModelId, entry.metadata?.creator])).toEqual([
    ["Cartesia Sonic 3.6", "Cartesia"],
    ["Hume Octave 2", "Hume AI"],
    ["Murf Speech Gen 2", "Murf AI"],
    ["Gemini 2.5 Pro TTS", "Google"],
    ["Gemini 3.8 Flash TTS", "Google"],
    ["Eleven v3", "ElevenLabs"],
    ["Realtime TTS-2", "Inworld AI"],
  ])
  expect(speech.taskCostsFrom).toBe("designArenaTts")
  expect(speech.href).toBe("https://artificialanalysis.ai/text-to-speech/arena")
})
