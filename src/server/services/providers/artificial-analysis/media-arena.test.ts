import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"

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
const speech = new ArtificialAnalysisArenaProvider(AA_TEXT_TO_SPEECH)

const rating = fc.double({ min: 1, max: 3_000, noNaN: true })
const arenaRow = fc.record({
  name: fc.string({ minLength: 1 }).filter((name) => name.trim().length > 0),
  slug: fc.stringMatching(/^[a-z0-9]+(-[a-z0-9]+){0,3}$/),
  model_creator: fc.option(
    fc.record({ name: fc.oneof(fc.constant("Fal"), fc.string({ minLength: 1 })) }),
    { nil: undefined },
  ),
  elo: fc.oneof(
    { weight: 4, arbitrary: rating },
    fc.constantFrom(null, 0, -5, Infinity, NaN, "1100"),
  ),
  ci_95: fc.option(fc.oneof(fc.constant(0), fc.double({ min: 0, max: 100, noNaN: true }))),
})

it.prop([fc.array(arenaRow, { maxLength: 10 })])(
  "reads each rated model's rating and 95% interval, dropping a row without a rating",
  (rows) => {
    const data = rows.map((row, index) => ({ id: `row-${index}`, ...row }))
    const rated = data.filter(
      (row) => typeof row.elo === "number" && Number.isFinite(row.elo) && row.elo > 0,
    )
    if (rated.length === 0) {
      expect(() => parseArtificialAnalysisArena({ data })).toThrow("no parseable rows")
      return
    }

    const payload = parseArtificialAnalysisArena({ tier: "free", data })
    const metricRows = video.toMetricRows(payload)

    expect(payload.dropped.map((row) => row.id)).toEqual(
      data.filter((row) => !rated.includes(row)).map((row) => row.id),
    )
    expect(metricRows.map((row) => row.rawId)).toEqual(rated.map((row) => row.slug))
    metricRows.forEach((row, index) => {
      const { ci_95: ci, model_creator: creator } = rated[index]
      const elo = Number(rated[index].elo)
      expect(row).toMatchObject({ mode: "off", level: "default", metrics: { score: elo } })
      // A zero-width interval isn't drawn.
      expect(row.measurements?.score?.interval).toEqual(
        ci ? { low: elo - ci, high: elo + ci } : undefined,
      )
      // A host isn't the lab that made the model.
      if (creator == null || creator.name === "Fal") expect(row.metadata?.creator).toBeNull()
      else expect(row.metadata?.creator).toBeTruthy()
    })
  },
)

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

function arenaRowNamed(name: string, creator: string) {
  return {
    id: name,
    name,
    slug: name.toLowerCase().replaceAll(" ", "-"),
    model_creator: { name: creator },
    elo: 1100,
    ci_95: 10,
  }
}

it("names speech models as the other sources do", () => {
  const rows = speech.toMetricRows(
    parseArtificialAnalysisArena({
      data: [
        arenaRowNamed("Sonic 3.6", "Cartesia"),
        arenaRowNamed("Octave 2", "Hume AI"),
        arenaRowNamed("Murf Speech Gen 2", "Murf AI"),
        arenaRowNamed("Gemini 2.5 Pro (Dec 2025)", "Google"),
        arenaRowNamed("Gemini 3.8 Flash TTS", "Google"),
        arenaRowNamed("Eleven v3", "ElevenLabs"),
        arenaRowNamed("Realtime TTS-2", "Inworld"),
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
})

const word = fc.stringMatching(/^[A-Za-z0-9.-]{1,6}$/)
const mediaName = fc
  .tuple(
    fc.constantFrom("", "Gemini ", "Sonic ", "Nano Banana "),
    fc.array(word, { minLength: 1, maxLength: 3 }),
    fc.constantFrom(
      "",
      " TTS",
      " Instruct",
      " (720p)",
      " (Pro)",
      " (Dec 2025)",
      " (Tencent Cloud)",
      " (Gemini 3 Pro Image)",
    ),
  )
  .map(([lead, words, tail]) => `${lead}${words.join(" ")}${tail}`)

it.prop([
  fc.constantFrom(image, video, speech),
  mediaName,
  fc.constantFrom("Cartesia", "Hume AI", "Murf AI", "Google", "Fal", "Tencent"),
])("names a model so that its name read again names the same model", (arena, name, creator) => {
  const named = (displayName: string) =>
    arena.toMetricRows(
      parseArtificialAnalysisArena({ data: [{ ...arenaRowNamed(displayName, creator) }] }),
    )[0].sourceModelId
  const once = named(name)

  expect(named(once)).toBe(once)
})
