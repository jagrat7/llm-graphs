import { expect, it } from "vitest"

import fixture from "../../model-aggregator/fixtures/artificial-analysis-speech-to-speech.json"
import {
  ArtificialAnalysisSpeechProvider,
  BIG_BENCH_AUDIO,
  FULL_DUPLEX_BENCH,
  TAU_VOICE,
  speechModel,
  type SpeechToSpeechRow,
} from "./speech-to-speech"

function row(slug: string, name: string, scores: Partial<SpeechToSpeechRow> = {}) {
  return {
    id: slug,
    slug,
    name,
    model_creator: { name: "OpenAI" },
    bba_score: null,
    fdb_score: null,
    tau_voice_score: null,
    ...scores,
  }
}

it.each([
  ["gpt-realtime-2-high", "GPT-Realtime-2 High", "GPT-Realtime-2", "gpt-realtime-2", "high"],
  ["phonic-1-high", "Phonic 1 (High)", "Phonic 1", "phonic-1", "high"],
  [
    "gpt-live-1-diamond-alpha-sol-low",
    "GPT-Live-1 (Sol, low)",
    "GPT-Live-1 Sol",
    "gpt-live-1-diamond-alpha-sol",
    "low",
  ],
  [
    "gemini-3-1-flash-audio-preview-mar-2026-minimal",
    "Gemini 3.1 Flash Audio Preview (Mar 2026) - Minimal",
    "Gemini 3.1 Flash Audio Preview Mar 2026",
    "gemini-3-1-flash-audio-preview-mar-2026",
    "minimal",
  ],
  [
    "eleven-realtime-v1-max",
    "Eleven Realtime v1 Max",
    "Eleven Realtime v1 Max",
    "eleven-realtime-v1-max",
    "default",
  ],
  ["moshi", "Moshi", "Moshi", "moshi", "default"],
  [
    "gemini-2-5-flash-native-audio-preview-sep-2025",
    "Gemini 2.5 Flash Native Audio Preview (Sep 2025)",
    "Gemini 2.5 Flash Native Audio Preview Sep 2025",
    "gemini-2-5-flash-native-audio-preview-sep-2025",
    "default",
  ],
])("reads %s as %s at its effort", (slug, name, model, id, level) => {
  expect(speechModel({ slug, name })).toMatchObject({ name: model, sourceModelId: id, level })
})

it("lists only the models a benchmark scored, as percentages", () => {
  const payload = {
    rows: [
      row("gpt-realtime-2-high", "GPT-Realtime-2 High", { bba_score: 0.97, fdb_score: 0.95 }),
      row("moshi", "Moshi", { fdb_score: 0.61 }),
      row("gpt-5-chatgpt", "GPT-5 (ChatGPT)"),
    ],
    dropped: [],
  }

  const reasoning = new ArtificialAnalysisSpeechProvider(BIG_BENCH_AUDIO).toMetricRows(payload)
  const dynamics = new ArtificialAnalysisSpeechProvider(FULL_DUPLEX_BENCH).toMetricRows(payload)

  expect(
    reasoning.map((entry) => [entry.sourceModelId, entry.mode, entry.level, entry.metrics]),
  ).toEqual([["gpt-realtime-2", "on", "high", { score: 97 }]])
  expect(
    dynamics.map((entry) => [entry.sourceModelId, entry.metrics.conversationalDynamics]),
  ).toEqual([
    ["gpt-realtime-2", 95],
    ["moshi", 61],
  ])
})

it("reads a Thinking run as reasoning, and leaves a run that states neither mode unknown", () => {
  const reasoning = new ArtificialAnalysisSpeechProvider(BIG_BENCH_AUDIO).toMetricRows(
    fixture.payload,
  )
  const run = (id: string) => reasoning.find((entry) => entry.sourceModelId === id)

  expect(run("gemini-2-5-flash-native-audio-dialog-thinking")).toMatchObject({
    mode: "on",
    level: "default",
    metrics: { score: 91 },
  })
  expect(run("gemini-2-5-flash-native-audio-dialog")).toMatchObject({
    mode: "unknown",
    level: "default",
  })
  expect(run("gpt-realtime-2")).toMatchObject({ mode: "on", level: "high" })
})

it("joins one upstream run across the voice benchmarks", () => {
  const runs = [BIG_BENCH_AUDIO, FULL_DUPLEX_BENCH, TAU_VOICE].map((benchmark) =>
    new ArtificialAnalysisSpeechProvider(benchmark)
      .toMetricRows(fixture.payload)
      .filter((entry) => entry.sourceModelId === "eleven-realtime-v1-max")
      .map((entry) => `${entry.sourceModelId}/${entry.mode}/${entry.level}`),
  )

  expect(runs).toEqual([
    ["eleven-realtime-v1-max/unknown/default"],
    ["eleven-realtime-v1-max/unknown/default"],
    ["eleven-realtime-v1-max/unknown/default"],
  ])
})
