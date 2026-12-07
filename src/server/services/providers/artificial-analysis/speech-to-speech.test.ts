import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"

import fixture from "../../model-aggregator/fixtures/artificial-analysis-speech-to-speech.json"
import {
  ArtificialAnalysisSpeechProvider,
  BIG_BENCH_AUDIO,
  FULL_DUPLEX_BENCH,
  TAU_VOICE,
  speechModel,
} from "./speech-to-speech"

const BENCHMARKS = [BIG_BENCH_AUDIO, FULL_DUPLEX_BENCH, TAU_VOICE]

/** How AA spells an effort level in a voice model's name, and the level it means. */
const LEVEL_WORDS = [
  ["Minimal", "minimal"],
  ["low", "low"],
  ["Medium", "medium"],
  ["Med", "medium"],
  ["High", "high"],
  ["xHigh", "xhigh"],
  ["XHIGH", "xhigh"],
] as const

/** A voice model's name with no effort word of its own, perhaps with a dated parenthetical. */
const baseName = fc.tuple(
  fc.stringMatching(
    /^[A-Z][A-Za-z0-9]{0,5}(-[A-Za-z0-9]{1,4}){0,2}( [A-Z0-9][a-z0-9.]{0,4}){0,2}$/,
  ),
  fc.option(fc.constantFrom("Mar 2026", "Sep 2025", "Preview")),
)
const slugBase = fc.stringMatching(/^[a-z]{1,6}(-[a-z0-9]{1,4}){0,2}-[0-9]$/)

it.prop([
  baseName,
  fc.constantFrom(...LEVEL_WORDS),
  fc.constantFrom("space", "brackets", "dash", "variant"),
  fc.stringMatching(/^[A-Z][a-z]{1,5}$/),
  slugBase,
])(
  "splits a stated effort off the name and slug alike, in every way AA writes it",
  ([plain, dated], [word, level], format, variant, slug) => {
    const base = dated ? `${plain} (${dated})` : plain
    const name = {
      space: `${base} ${word}`,
      brackets: `${base} (${word})`,
      dash: `${base} - ${word}`,
      variant: `${base} (${variant}, ${word})`,
    }[format]
    const model = [plain, dated, format === "variant" ? variant : null].filter(Boolean).join(" ")

    expect(speechModel({ name, slug: `${slug}-${level}` })).toEqual({
      name: model,
      sourceModelId: slug,
      mode: "on",
      level,
    })
  },
)

it.prop([
  baseName,
  fc.constantFrom(null, "Max", "MAX", ...LEVEL_WORDS.map(([word]) => word)),
  fc.constantFrom("", "-max", "-pro"),
  slugBase,
])(
  "keeps the whole slug as the model, at its only setting, unless the slug states the name's level",
  ([plain, dated], word, suffix, slug) => {
    // "Max" names a tier, as in "Eleven Realtime v1 Max", never an effort.
    const fullSlug = `${slug}${suffix}`
    const name = word ? `${plain} ${word}` : dated ? `${plain} (${dated})` : plain

    expect(speechModel({ name, slug: fullSlug })).toEqual({
      name: name.replace(/[()]/g, ""),
      sourceModelId: fullSlug,
      mode: "unknown",
      level: "default",
    })
  },
)

const score = fc.option(fc.double({ min: 0, max: 1, noNaN: true }))

it.prop([
  fc.array(
    fc.record({ bba_score: score, fdb_score: score, tau_voice_score: score, slug: slugBase }),
    { maxLength: 8 },
  ),
])("lists only the models a benchmark scored, as percentages", (scores) => {
  const rows = scores.map((row, index) => ({
    ...row,
    id: `row-${index}`,
    name: `Model ${index}`,
    model_creator: null,
  }))

  for (const benchmark of BENCHMARKS) {
    const scored = rows.filter((row) => row[benchmark.field] != null)
    const metricRows = new ArtificialAnalysisSpeechProvider(benchmark).toMetricRows({
      rows,
      dropped: [],
    })

    expect(metricRows.map((row) => row.rawId)).toEqual(scored.map((row) => row.slug))
    metricRows.forEach((row, index) => {
      const value = row.metrics[benchmark.metric]!
      expect(Object.keys(row.metrics)).toEqual([benchmark.metric])
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThanOrEqual(100)
      expect(Math.abs(value - scored[index][benchmark.field]! * 100)).toBeLessThanOrEqual(0.05)
    })
  }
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
  const runs = BENCHMARKS.map((benchmark) =>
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
