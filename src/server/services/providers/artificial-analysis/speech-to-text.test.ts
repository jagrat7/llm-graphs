import { expect, it } from "vitest"
import {
  ArtificialAnalysisSpeechToTextProvider,
  parseSpeechToTextPage,
  speechToTextModel,
} from "./speech-to-text"

function hostModel(
  id: string,
  displayName: string,
  host: string,
  model: string,
  creator: string,
  values: { pricePer1kMinutes?: number | null; aaWerIndex?: number | null } = {},
) {
  return {
    id,
    displayName,
    pricePer1kMinutes: 3,
    aaWerIndex: 0.04,
    ...values,
    host: { name: host },
    model: { name: model, releaseDate: "2025-01-01", creator: { name: creator } },
  }
}

const SCRIBE = hostModel(
  "scribe",
  "Scribe v3",
  "ElevenLabs",
  "Scribe v3, ElevenLabs",
  "ElevenLabs",
  {
    pricePer1kMinutes: 3.333333,
    aaWerIndex: 0.0195,
  },
)
const GEMINI = hostModel(
  "gemini",
  "Gemini 3 Flash (High)",
  "Google",
  "Gemini 3 Flash (High), Google",
  "Google",
)
const WHISPER = hostModel(
  "whisper",
  "Whisper (L, v3), fal.ai",
  "fal.ai",
  "Whisper Large v3, OpenAI",
  "OpenAI",
)
const WIZPER = hostModel(
  "wizper",
  "Wizper (L, v3), fal.ai",
  "fal.ai",
  "Whisper Large v3, OpenAI",
  "OpenAI",
)
const TOGETHER = hostModel(
  "together",
  "Whisper Large v3, together.ai",
  "Together AI",
  "Whisper Large v3, OpenAI",
  "OpenAI",
  { aaWerIndex: null },
)

/** A page whose full list refers back to the default selection, as the live page does. */
function page() {
  const selected = [SCRIBE, GEMINI, WHISPER]
  const flight = `7c:${JSON.stringify(["$", "$L7f", null, { defaultSelected: selected }])}\n82:${JSON.stringify(
    {
      hostModels: [
        "$7c:props:children:props:defaultSelected:0",
        "$7c:props:children:props:defaultSelected:1",
        "$7c:props:children:props:defaultSelected:2",
        WIZPER,
        TOGETHER,
        { id: "broken", displayName: "Broken" },
        { displayName: "Nameless" },
      ],
    },
  )}\n`
  const half = Math.floor(flight.length / 2)
  return [flight.slice(0, half), flight.slice(half)]
    .map((part) => `<script>self.__next_f.push(${JSON.stringify([1, part])})</script>`)
    .join("")
}

it("reads every host model from both lists, once each", () => {
  const payload = parseSpeechToTextPage(page())
  expect(payload.rows.map((row) => row.id)).toEqual([
    "scribe",
    "gemini",
    "whisper",
    "wizper",
    "together",
  ])
  expect(payload.rows[0]).toEqual({
    id: "scribe",
    displayName: "Scribe v3",
    host: "ElevenLabs",
    model: "Scribe v3, ElevenLabs",
    creator: "ElevenLabs",
    releaseDate: "2025-01-01",
    pricePer1kMinutes: 3.333333,
    wer: 0.0195,
  })
  // Malformed rows, with an id or without one, are reported rather than skipped.
  expect(payload.dropped).toEqual([
    expect.objectContaining({ id: "broken" }),
    expect.objectContaining({ id: null }),
  ])
})

it("refuses a page without its host-model lists", () => {
  expect(() => parseSpeechToTextPage("<html></html>")).toThrow("defaultSelected missing")
})

it("drops the creator suffix and splits a stated effort off the name", () => {
  expect(speechToTextModel("Scribe v3, ElevenLabs", "ElevenLabs")).toEqual({
    name: "Scribe v3",
    level: null,
  })
  expect(speechToTextModel("Gemini 3 Flash (High), Google", "Google")).toEqual({
    name: "Gemini 3 Flash",
    level: "high",
  })
  expect(speechToTextModel("Nova-3, Deepgram", "Deepgram")).toEqual({
    name: "Deepgram Nova-3",
    level: null,
  })
  expect(speechToTextModel("Gemini 2.5 Lite, Google", "Google")).toEqual({
    name: "Gemini 2.5 Flash-Lite",
    level: null,
  })
  expect(speechToTextModel("Cloud Speech-To-Text (Chirp), Google", "Google")).toEqual({
    name: "Cloud Speech-To-Text (Chirp)",
    level: null,
  })
})

it("plots word accuracy as 100 minus the error rate, priced per 1,000 minutes", () => {
  const provider = new ArtificialAnalysisSpeechToTextProvider()
  const rows = provider.toMetricRows(parseSpeechToTextPage(page()))
  const byId = new Map(rows.map((row) => [row.rawId, row]))

  expect(byId.get("scribe")).toMatchObject({
    sourceModelId: "Scribe v3",
    mode: "unknown",
    level: "default",
    metrics: { score: 98.05, costPerTask: 3.333333 },
    metadata: { name: "Scribe v3", creator: "ElevenLabs" },
  })
  expect(byId.get("scribe")?.configuration).toBeUndefined()
  expect(byId.get("scribe")?.measurements?.score?.detail).toContain("1.95% AA-WER")
  expect(byId.get("gemini")).toMatchObject({
    sourceModelId: "Gemini 3 Flash",
    mode: "on",
    level: "high",
  })
  expect(byId.get("together")).toMatchObject({
    configuration: "Together AI",
    metrics: { score: null, costPerTask: 3 },
  })
  // One host serving the model twice names each run its own way.
  expect(byId.get("whisper")?.configuration).toBe("Whisper (L, v3), fal.ai")
  expect(byId.get("wizper")?.configuration).toBe("Wizper (L, v3), fal.ai")
})
