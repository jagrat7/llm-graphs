import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import { aggregateModels, withoutUnlabeledRuns } from "./derive"
import { buildDiagnostics } from "./diagnostics"
import type { MetricRow } from "../providers"
import { allFixtureInputs } from "./fixture-inputs"
import type { AggregatorInputs, MetricSourceInput } from "./model-aggregator.types"

const WORDS = ["gpt", "claude", "opus", "kimi", "happy", "horse", "instruct", "max"]
const NUMBERS = ["1", "4", "5", "2025", "06", "16", "20250219", "0324"]

/** Model ids from a small vocabulary, spelled every way sources spell them, so ids collide. */
const modelIdArb = fc
  .record({
    vendor: fc.constantFrom(null, "openai", "anthropic", "moonshotai"),
    words: fc.array(fc.constantFrom(...WORDS, ...NUMBERS), { minLength: 1, maxLength: 4 }),
    separator: fc.constantFrom("-", " ", ".", "_"),
    upper: fc.boolean(),
  })
  .map(({ vendor, words, separator, upper }) => {
    const id = words.join(separator)
    return `${vendor ? `${vendor}/` : ""}${upper ? id.toUpperCase() : id}`
  })

const metricRowArb = (sourceModelId: string) =>
  fc
    .record({
      mode: fc.constantFrom("on", "off", "unknown"),
      level: fc.constantFrom("low", "high", "max", "unknown", "16k"),
      configuration: fc.constantFrom(undefined, "fallbacks"),
      creator: fc.constantFrom(null, "OpenAI", "Anthropic", "Kimi"),
      name: fc.constantFrom(null, "", sourceModelId),
      conflicted: fc.boolean(),
      score: fc.double({ min: 0, max: 100, noNaN: true }),
    })
    .map(
      ({ mode, level, configuration, creator, name, conflicted, score }): MetricRow => ({
        sourceModelId,
        rawId: sourceModelId,
        mode,
        level,
        ...(configuration ? { configuration } : {}),
        metrics: { score },
        metadata: { name, creator, releaseDate: null },
        effortConflict: conflicted ? "labels disagree" : null,
      }),
    )

const metricSourceArb = (name: MetricSourceInput["name"]) =>
  fc
    .uniqueArray(modelIdArb, { minLength: 1, maxLength: 5 })
    .chain((ids) =>
      fc.tuple(...ids.map((id) => fc.array(metricRowArb(id), { minLength: 1, maxLength: 3 }))),
    )
    .map(
      (rows): MetricSourceInput => ({
        name,
        fetchedAt: null,
        version: null,
        rows: rows.flat(),
        dropped: [],
      }),
    )

const inputsArb = fc
  .record({
    names: fc.uniqueArray(
      fc.constantFrom<MetricSourceInput["name"]>(
        "terminalBench",
        "arena",
        "designArena",
        "artificialAnalysisImage",
      ),
      { minLength: 1, maxLength: 3 },
    ),
    catalog: fc.uniqueArray(modelIdArb, { maxLength: 4 }),
  })
  .chain(({ names, catalog }) =>
    fc.tuple(...names.map(metricSourceArb)).map(
      (metricSources): AggregatorInputs => ({
        metricSources,
        catalog: {
          fetchedAt: null,
          version: null,
          payload: {
            rows: catalog.map((id) => ({
              id: id.includes("/") ? id : `acme/${id}`,
              name: id,
              release_date: null,
              family: null,
            })),
            dropped: [],
            providers: [],
            logos: {},
            genericLogo: "",
          },
        },
      }),
    ),
  )

describe("aggregating any sources", () => {
  it.prop([inputsArb])("breaks no invariant", (inputs) => {
    const result = aggregateModels(inputs)
    const ids = result.snapshot.entries.map((modelEntry) => modelEntry.id)

    expect(buildDiagnostics(result).failures).toMatchObject({
      duplicateEntryIds: [],
      emptyNames: [],
      unattachedRows: [],
    })
    expect(ids).toEqual(ids.toSorted())
    expect(result.provenance.map((from) => from.id)).toEqual(ids)
    for (const source of inputs.metricSources) {
      const listed = result.snapshot.variants[source.name]
      for (const variant of listed) expect(ids).toContain(variant.entryId)
      for (const row of source.rows.filter((candidate) => !unlabeledRun(candidate))) {
        expect(listed.some((variant) => variant.metrics === row.metrics)).toBe(true)
      }
    }
  })

  it.prop([inputsArb])("names the same entries whichever order the sources arrive in", (inputs) => {
    const reversed = { ...inputs, metricSources: inputs.metricSources.toReversed() }

    expect(aggregateModels(reversed).snapshot.entries).toEqual(
      aggregateModels(inputs).snapshot.entries,
    )
  })

  it.prop([
    fc.uniqueArray(fc.constantFrom("happy", "horse", "sea", "dream", "blue", "fox"), {
      minLength: 2,
      maxLength: 3,
    }),
    fc.integer({ min: 1, max: 99 }),
    fc.boolean(),
  ])(
    "joins names that differ only in spacing, unless one source spells the model both ways",
    (words, version, bothWays) => {
      const spaced = `${words.join(" ")} ${version}`
      const closed = `${words.join("")}-${version}`
      const { provenance } = aggregateModels({
        metricSources: [
          namedSource("designArenaVideo", bothWays ? [spaced, closed] : [spaced]),
          namedSource("artificialAnalysisVideo", [closed]),
        ],
        catalog: { fetchedAt: null, version: null, payload: null },
      })

      expect(provenance.map((from) => from.joinedBy).includes("spacing")).toBe(!bothWays)
      if (!bothWays)
        expect(provenance.map((from) => from.id)).toEqual([`${words.join("-")}-${version}`])
    },
  )
})

const runRowArb = fc
  .record({
    mode: fc.constantFrom("on", "off", "unknown"),
    level: fc.constantFrom("low", "max", "16k", "unknown"),
    harness: fc.constantFrom(undefined, "agent"),
    configuration: fc.constantFrom(undefined, "fallbacks"),
    conflicted: fc.boolean(),
  })
  .map(
    ({ mode, level, harness, configuration, conflicted }): MetricRow => ({
      ...metricRow(mode, level, configuration),
      ...(harness ? { harness } : {}),
      effortConflict: conflicted ? "slug says non-reasoning" : null,
    }),
  )

const runOf = (row: MetricRow) => `${row.harness ?? ""}/${row.configuration ?? ""}`
const vouches = (row: MetricRow) => row.level !== "unknown" && row.effortConflict == null

describe("withoutUnlabeledRuns", () => {
  it.prop([fc.array(runRowArb, { maxLength: 8 })])(
    "drops only unlabeled reasoning runs, and only beside a named effort of the same run",
    (rows) => {
      const kept = withoutUnlabeledRuns(rows)
      const vouched = new Set(rows.filter(vouches).map(runOf))

      expect(kept).toEqual(rows.filter((row) => kept.includes(row)))
      for (const row of rows) {
        if (!unlabeledRun(row) || !vouched.has(runOf(row))) expect(kept).toContain(row)
      }
      for (const row of kept) {
        expect(unlabeledRun(row) && vouched.has(runOf(row)), runOf(row)).toBe(false)
      }
      expect(withoutUnlabeledRuns(kept)).toEqual(kept)
    },
  )
})

describe("regressions on the real payloads", () => {
  const all = aggregateModels(allFixtureInputs())
  const joined = (id: string) => all.provenance.find((candidate) => candidate.id === id)
  const levelsOf = (source: "arcPrize" | "automationBench", id: string) =>
    all.snapshot.variants[source]
      .filter((variant) => variant.entryId === id)
      .toSorted((left, right) => left.effortOrder - right.effortOrder)
      .map((variant) => `${variant.mode}/${variant.level}`)

  // Regression: 62f9f31, non-reasoning off/unknown ranked after max, so the line fell back to it.
  it("draws ARC's non-reasoning GPT-6 Astra before its lowest effort", () => {
    expect(levelsOf("arcPrize", "gpt-6-astra")).toEqual([
      "off/unknown",
      "on/low",
      "on/medium",
      "on/high",
      "on/xhigh",
      "on/max",
    ])
  })

  // Regression: ad26376, an unlabeled run beside named efforts was drawn after max.
  it("drops AutomationBench's unlabeled GPT-5.6 Luna run beside its named efforts", () => {
    expect(levelsOf("automationBench", "gpt-5-6-luna")).toEqual([
      "on/low",
      "on/medium",
      "on/high",
      "on/xhigh",
      "on/max",
    ])
  })

  // Regression: 930feb9, AA's spelling renamed DesignArena's entry and broke saved picks.
  it("keeps DesignArena's Seedream Lite 5.0 id once Artificial Analysis lists it too", () => {
    expect(joined("seedream-lite-5-0")?.members).toEqual([
      { source: "artificialAnalysisImage", id: "Seedream 5.0 Lite" },
      { source: "designArena", id: "Seedream Lite 5.0" },
    ])
    expect(joined("seedream-5-0-lite")).toBeUndefined()
  })

  // Regression: 1c0a71c, Nano Banana 2 Lite lost the official name in its brackets and split off.
  it("files Nano Banana 2 Lite under the Gemini name it gives in brackets", () => {
    expect(joined("gemini-3-1-flash-lite-image")?.members).toContainEqual({
      source: "artificialAnalysisImage",
      id: "Gemini 3.1 Flash Lite Image",
    })
  })

  // Regression: 42f3ea7, "Gemini 2.5 Lite" split from Flash-Lite and Nova-3 was filed under Amazon.
  it("files AA's Gemini 2.5 Lite transcription under Flash-Lite, and Deepgram's Nova under Deepgram", () => {
    const entryOf = (source: "artificialAnalysis" | "artificialAnalysisSpeechToText") =>
      all.snapshot.variants[source].find((variant) => variant.entryId === "gemini-2-5-flash-lite")
    expect(entryOf("artificialAnalysisSpeechToText")).toBeDefined()
    expect(entryOf("artificialAnalysis")).toBeDefined()
    expect(joined("gemini-2-5-lite")).toBeUndefined()
    expect(all.snapshot.entries.find((entry) => entry.id === "deepgram-nova-3")?.vendor).toBe(
      "deepgram",
    )
  })

  // Regression: 430e63f, a numbered clash id took another model's free id and its saved picks.
  it("keeps a model's id when the same source later lists two clashing spellings of another", () => {
    expect(entryFor(["llama-3.2", "llama-3.2-instruct"], "llama-3.2")).toBe("llama-3-2")
    expect(entryFor(["llama-3.2", "llama-3.2-instruct", "Llama 3", "llama-3"], "llama-3.2")).toBe(
      "llama-3-2",
    )
  })
})

/** The entry `sourceModelId` lands on when one source lists `ids`. */
function entryFor(ids: Array<string>, sourceModelId: string) {
  return aggregateModels({
    metricSources: [namedSource("terminalBench", ids)],
    catalog: { fetchedAt: null, version: null, payload: null },
  }).provenance.find((from) => from.members.some((member) => member.id === sourceModelId))?.id
}

function namedSource(name: MetricSourceInput["name"], ids: Array<string>): MetricSourceInput {
  return { name, fetchedAt: null, version: null, rows: ids.map(namedRow), dropped: [] }
}

function namedRow(sourceModelId: string): MetricRow {
  return { ...metricRow("off", "default"), sourceModelId, rawId: sourceModelId }
}

function metricRow(mode: MetricRow["mode"], level: string, configuration?: string): MetricRow {
  return {
    sourceModelId: "m",
    rawId: "m",
    mode,
    level,
    ...(configuration ? { configuration } : {}),
    metrics: {},
    metadata: { name: "m", creator: null, releaseDate: null },
    effortConflict: null,
  }
}

function unlabeledRun(row: MetricRow) {
  return row.mode !== "off" && row.level === "unknown"
}
