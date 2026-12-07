import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"

import {
  ArtificialAnalysisSpeechToTextProvider,
  parseSpeechToTextPage,
  speechToTextModel,
  type SpeechToTextRow,
} from "./speech-to-text"

const text = fc.string({ minLength: 1 }).filter((value) => value.trim().length > 0)
const hostModel = fc.record({
  displayName: text,
  pricePer1kMinutes: fc.option(fc.double({ min: 0, max: 100, noNaN: true }), { nil: undefined }),
  aaWerIndex: fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: undefined }),
  host: fc.record({ name: text }),
  model: fc.record({
    name: text,
    releaseDate: fc.option(fc.string(), { nil: undefined }),
    creator: fc.record({ name: text }),
  }),
})

/** The page's flight data, cut into script chunks wherever the stream happens to break. */
function page(flight: string, cuts: Array<number>) {
  const points = [...new Set(cuts.map((cut) => cut % (flight.length + 1)))].toSorted(
    (left, right) => left - right,
  )
  const chunks = [0, ...points].map((start, index) =>
    flight.slice(start, points[index] ?? flight.length),
  )
  return chunks
    .map(
      (chunk) =>
        // Next.js escapes `<` so a chunk can never close its own script element.
        `<script>self.__next_f.push(${JSON.stringify([1, chunk]).replaceAll("<", "\\u003c")})</script>`,
    )
    .join("")
}

it.prop(
  [
    fc.uniqueArray(
      fc.tuple(
        fc.string({ minLength: 1 }).filter((id) => id !== "broken"),
        hostModel,
      ),
      {
        minLength: 1,
        maxLength: 6,
        selector: ([id]) => id,
      },
    ),
    fc.nat(),
    fc.array(fc.nat(), { maxLength: 6 }),
    fc.constantFrom(null, "defaultSelected", "hostModels"),
  ],
  { numRuns: 60 },
)(
  "reads every host model from both lists once each, however the stream is cut",
  (models, split, cuts, missing) => {
    const rows = models.map(([id, model]) => ({ id, ...model }))
    const selectedCount = split % (rows.length + 1)
    const selected = rows.slice(0, selectedCount)
    const malformed = [{ id: "broken", displayName: "Broken" }, { displayName: "Nameless" }]
    const lists = {
      defaultSelected: selected,
      // The full list refers back to the default selection rather than repeating it.
      hostModels: [
        ...selected.map((_, index) => `$7c:props:children:props:defaultSelected:${index}`),
        ...rows.slice(selectedCount),
        ...malformed,
      ],
    }
    const flight = Object.entries(lists)
      .filter(([list]) => list !== missing)
      .map(([list, value], index) => `${index}a:${JSON.stringify({ [list]: value })}\n`)
      .join("")
    const html = `<script>self.__next_f.push(oops</script>${page(flight, cuts)}`

    if (missing) {
      expect(() => parseSpeechToTextPage(html)).toThrow(`${missing} missing`)
      return
    }
    const payload = parseSpeechToTextPage(html)

    expect(payload.rows.map((row) => row.id)).toEqual(rows.map((row) => row.id))
    payload.rows.forEach((row, index) => {
      expect(row).toMatchObject({
        displayName: rows[index].displayName.trim(),
        host: rows[index].host.name.trim(),
        wer: rows[index].aaWerIndex ?? null,
        pricePer1kMinutes: rows[index].pricePer1kMinutes ?? null,
      })
    })
    // Malformed rows, with an id or without one, are reported rather than skipped.
    expect(payload.dropped.map((row) => row.id)).toEqual(["broken", null])
  },
)

/** How AA spells a stated effort inside a model's brackets, and the level it means. */
const LEVELS = [
  ["High", "high"],
  ["low", "low"],
  ["Minimal", "minimal"],
  ["Extra High", "xhigh"],
  ["Medium Effort", "medium"],
] as const

const modelName = fc
  .tuple(
    fc.stringMatching(/^[A-Z][A-Za-z0-9.-]{0,6}( [A-Za-z0-9.-]{1,5}){0,2}$/),
    fc.constantFrom("", " (Chirp)", " (Beta)"),
  )
  .map(([name, tag]) => `${name}${tag}`)
  .filter((name) => name !== "Gemini 2.5 Lite")
const creator = fc
  .stringMatching(/^[A-Z][A-Za-z.]{1,8}( AI)?$/)
  .filter((name) => name !== "Deepgram")

it.prop([
  modelName,
  creator,
  fc.option(fc.constantFrom(...LEVELS)),
  fc.constantFrom("as is", "lower", "upper", "none"),
])(
  "drops the creator suffix and splits a stated effort off the name",
  (name, lab, effort, suffix) => {
    const stated = effort ? `${name} (${effort[0]})` : name
    const model =
      suffix === "none"
        ? stated
        : `${stated}, ${suffix === "lower" ? lab.toLowerCase() : suffix === "upper" ? lab.toUpperCase() : lab}`

    expect(speechToTextModel(model, lab)).toEqual({ name, level: effort?.[1] ?? null })
  },
)

it("names a model the way the lab and AA's language board spell it", () => {
  // Deepgram's Nova would otherwise be filed under Amazon's Nova.
  expect(speechToTextModel("Nova-3, Deepgram", "Deepgram")).toEqual({
    name: "Deepgram Nova-3",
    level: null,
  })
  expect(speechToTextModel("Gemini 2.5 Lite, Google", "Google")).toEqual({
    name: "Gemini 2.5 Flash-Lite",
    level: null,
  })
})

const row = fc.record({
  displayName: fc.string(),
  host: fc.constantFrom("Google", "google cloud", "fal.ai", "Together AI", "ElevenLabs"),
  model: fc.constantFrom("Whisper Large v3", "Gemini 3 Flash (High)", "Scribe v3", "Chirp (2)"),
  creator: fc.constantFrom("Google", "OpenAI", "ElevenLabs"),
  releaseDate: fc.constant(null),
  pricePer1kMinutes: fc.option(fc.double({ min: 0, max: 100, noNaN: true })),
  wer: fc.option(fc.double({ min: 0, max: 1, noNaN: true })),
})

it.prop([fc.array(row, { minLength: 1, maxLength: 8 })])(
  "plots word accuracy against price, and never folds two hosts' runs together",
  (generated) => {
    const rows: Array<SpeechToTextRow> = generated.map((entry, index) => ({
      ...entry,
      id: `row-${index}`,
      displayName: `${entry.displayName} #${index}`,
    }))
    const metricRows = new ArtificialAnalysisSpeechToTextProvider().toMetricRows({
      rows,
      dropped: [],
    })
    const thirdParty: Array<string> = []

    metricRows.forEach((metricRow, index) => {
      const source = rows[index]
      expect(metricRow.rawId).toBe(source.id)
      expect(metricRow.metrics.costPerTask).toBe(source.pricePer1kMinutes)
      if (source.wer == null) expect(metricRow.metrics.score).toBeNull()
      else expect(Math.abs(metricRow.metrics.score! - (100 - source.wer * 100))).toBeLessThan(1e-4)
      expect(metricRow.sourceModelId).not.toMatch(/[()]/)
      expect(metricRow.mode === "on").toBe(metricRow.level !== "default")

      const ownLab = source.host.toLowerCase().startsWith(source.creator.toLowerCase())
      if (ownLab) {
        expect(metricRow.configuration).toBeUndefined()
      } else {
        expect([source.host, source.displayName]).toContain(metricRow.configuration)
        thirdParty.push(`${metricRow.sourceModelId}\u0000${metricRow.configuration}`)
      }
    })
    expect(new Set(thirdParty).size).toBe(thirdParty.length)
  },
)
