import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import { aggregateModels, type Derivation, withoutUnlabeledRuns } from "./derive"
import { buildDiagnostics } from "./diagnostics"
import { type MetricRow, ProvidersService } from "../providers"
import { allFixtureInputs, fixtureInputs, fixtures } from "./fixture-inputs"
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
        "deepswe",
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

const derivation = aggregateModels(fixtureInputs())
const { snapshot } = derivation
const report = buildDiagnostics(derivation)

function entry(id: string) {
  return snapshot.entries.find((candidate) => candidate.id === id)
}

function provenance(id: string) {
  return derivation.provenance.find((candidate) => candidate.id === id)
}

function variants(source: "deepswe" | "artificialAnalysis", id: string) {
  return snapshot.variants[source]
    .filter((variant) => variant.entryId === id)
    .map((variant) => `${variant.mode}/${variant.level}`)
}

describe("model aggregation", () => {
  it("ranks known effort levels low to high consistently across sources", () => {
    const fable = snapshot.variants.deepswe
      .filter((variant) => variant.entryId === "claude-fable-5")
      .toSorted((left, right) => left.effortOrder - right.effortOrder)

    expect(fable.map((variant) => variant.level)).toEqual(["low", "medium", "high", "xhigh", "max"])
    const aaMax = snapshot.variants.artificialAnalysis.find(
      (variant) => variant.entryId === "claude-fable-5" && variant.level === "max",
    )
    expect(aaMax?.effortOrder).toBe(fable.at(-1)?.effortOrder)
  })

  it("names a model the way models.dev does: gpt-6-astra is GPT-6 Astra", () => {
    expect(entry("gpt-6-astra")).toMatchObject({ name: "GPT-6 Astra", vendor: "openai" })
  })

  it("keeps max in qwen3-8-max's id instead of reading it as effort", () => {
    expect(entry("qwen3-8-max")).toBeDefined()
    expect(entry("qwen3-8")).toBeUndefined()
    expect(variants("artificialAnalysis", "qwen3-8-max")).toEqual(["unknown/unknown"])
  })

  it("pairs undated claude-3-7-sonnet with models.dev's -20250219", () => {
    expect(provenance("claude-3-7-sonnet-20250219")).toMatchObject({
      joinedBy: "date",
      members: [
        { source: "artificialAnalysis", id: "claude-3-7-sonnet" },
        { source: "modelsDev", id: "anthropic/claude-3-7-sonnet-20250219" },
      ],
    })
  })

  it("never pairs two different command-r dates", () => {
    const commandR = derivation.provenance.filter((candidate) => /^command-r-\d/.test(candidate.id))

    expect(commandR.length).toBeGreaterThan(0)
    for (const candidate of commandR) expect(candidate.joinedBy).toBe("key")
    expect(
      derivation.unresolvedDateGroups.some((group) =>
        group.ids.some((member) => member.id.startsWith("command-r-0")),
      ),
    ).toBe(true)
  })

  it("maps AA's Kimi creator to models.dev's moonshotai vendor", () => {
    const kimi = derivation.provenance.find(
      (candidate) =>
        candidate.creator === "Kimi" && candidate.metadataFrom === "artificialAnalysis",
    )

    expect(kimi?.vendorRule).toBe("creator vote")
    expect(entry(kimi?.id ?? "")?.vendor).toBe("moonshotai")
  })

  it("keeps every DeepSWE id as the entry id", () => {
    const deepsweIds = new Set(fixtures.deepswe.payload.rows.map((row) => row.model))
    const entryIds = new Set(snapshot.variants.deepswe.map((variant) => variant.entryId))

    expect(deepsweIds.size).toBe(28)
    expect(entryIds).toEqual(deepsweIds)
  })

  it("never lends Fable 5's AA on/max speed to its DeepSWE low row", () => {
    expect(variants("deepswe", "claude-fable-5")).toContain("on/low")
    expect(variants("artificialAnalysis", "claude-fable-5")).toEqual(["on/max"])
  })

  it("breaks no invariant on real payloads", () => {
    expect(report.failures).toEqual({
      duplicateEntryIds: [],
      emptyNames: [],
      unattachedRows: [],
      futureReleaseDates: [],
      droppedRows: [],
    })
    expect(report.counts.failures).toBe(0)
  })

  it("reports declined matches per source and per model, never per pair of sources", () => {
    expect(Object.keys(report.sources).toSorted()).toEqual(
      [...ProvidersService.names, "modelsDev"].toSorted(),
    )
    expect(report.unresolvedDateGroups).toContainEqual(
      expect.objectContaining({
        ids: expect.arrayContaining([
          { source: "modelsDev", id: "mistral/mistral-large-2411" },
          { source: "modelsDev", id: "mistral/mistral-large-2512" },
        ]),
      }),
    )
    expect(report.models.noSharedVariant).toContainEqual({
      id: "claude-sonnet-4-6",
      variants: { artificialAnalysis: ["off/high", "off/low", "on/max"], deepswe: ["on/high"] },
    })
  })

  it("reads a nameless AA row's slug level only where named rows state levels for its model", () => {
    const nameless = new Set([
      "gpt-6-astra-low",
      "qwen3-8-max",
      "mistral-medium",
      "claude-sonnet-4-6-non-reasoning-low-effort",
    ])
    const { snapshot: result } = aggregateModels(
      fixtureInputs({
        ...fixtures.artificialAnalysis,
        payload: {
          ...fixtures.artificialAnalysis.payload,
          rows: fixtures.artificialAnalysis.payload.rows.map((row) =>
            nameless.has(row.slug) ? { ...row, name: null } : row,
          ),
        },
      }),
    )
    const variantsOf = (id: string) =>
      result.variants.artificialAnalysis
        .filter((variant) => variant.entryId === id)
        .map((variant) => `${variant.mode}/${variant.level}`)

    expect(result.entries.some((candidate) => candidate.id === "gpt-6-astra-low")).toBe(false)
    expect(variantsOf("gpt-6-astra")).toContain("on/low")
    expect(variantsOf("qwen3-8-max")).toEqual(["unknown/unknown"])
    expect(variantsOf("mistral-medium")).toEqual(["unknown/unknown"])
    expect(variantsOf("claude-sonnet-4-6")).toContain("off/low")
  })

  it("matches the committed whole model-list snapshot and report", async () => {
    await expect(snapshotText(derivation)).toMatchFileSnapshot("./__snapshots__/models.jsonl")
    await expect(`${JSON.stringify(report, null, 2)}\n`).toMatchFileSnapshot(
      "./__snapshots__/diagnostics.json",
    )
  })
})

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
})

describe("effort order across sources", () => {
  const all = aggregateModels(allFixtureInputs()).snapshot

  it("draws ARC's non-reasoning GPT-6 Astra before its lowest effort", () => {
    const levels = all.variants.arcPrize
      .filter((variant) => variant.entryId === "gpt-6-astra")
      .toSorted((left, right) => left.effortOrder - right.effortOrder)
      .map((variant) => `${variant.mode}/${variant.level}`)

    expect(levels).toEqual(["off/unknown", "on/low", "on/medium", "on/high", "on/xhigh", "on/max"])
  })

  it("never ranks a non-reasoning run after a reasoning run of the same model", () => {
    for (const sourceVariants of Object.values(all.variants)) {
      const reasoning = new Map<string, number>()
      for (const variant of sourceVariants) {
        if (variant.mode !== "on") continue
        const key = `${variant.entryId}/${variant.harness}/${variant.configuration}`
        reasoning.set(key, Math.min(reasoning.get(key) ?? Infinity, variant.effortOrder))
      }

      for (const variant of sourceVariants.filter((candidate) => candidate.mode === "off")) {
        const key = `${variant.entryId}/${variant.harness}/${variant.configuration}`
        expect(variant.effortOrder).toBeLessThan(reasoning.get(key) ?? Infinity)
      }
    }
  })

  it("drops AutomationBench's unlabeled GPT-5.6 Luna run beside its named efforts", () => {
    const levels = all.variants.automationBench
      .filter((variant) => variant.entryId === "gpt-5-6-luna")
      .toSorted((left, right) => left.effortOrder - right.effortOrder)
      .map((variant) => `${variant.mode}/${variant.level}`)

    expect(levels).toEqual(["on/low", "on/medium", "on/high", "on/xhigh", "on/max"])
  })

  it("keeps a model AutomationBench lists only without an effort", () => {
    const kimi = all.variants.automationBench.filter((variant) => variant.entryId === "kimi-k3")

    expect(kimi.map((variant) => `${variant.mode}/${variant.level}`)).toEqual(["unknown/unknown"])
  })

  it("never draws an unlabeled reasoning run on a line of named efforts", () => {
    for (const sourceVariants of Object.values(all.variants)) {
      const named = new Set(
        sourceVariants
          .filter((variant) => variant.level !== "unknown")
          .map((variant) => `${variant.entryId}/${variant.harness}/${variant.configuration}`),
      )

      for (const variant of sourceVariants) {
        if (variant.mode === "off" || variant.level !== "unknown") continue
        const key = `${variant.entryId}/${variant.harness}/${variant.configuration}`
        expect(named.has(key), `${key} ${variant.mode}/${variant.level}`).toBe(false)
      }
    }
  })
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

describe("Arena display names", () => {
  const { snapshot: all, provenance: members } = aggregateModels(allFixtureInputs())

  it.each([
    ["Claude 3.5 Sonnet (20241022)", "modelsDev", "anthropic/claude-3-5-sonnet-20241022"],
    ["DeepSeek-V3 (0324)", "artificialAnalysis", "deepseek-v3-0324"],
    ["Command A (03-2025)", "modelsDev", "cohere/command-a-03-2025"],
    ["Claude Opus 4.5 (High, 32K, 20251101)", "modelsDev", "anthropic/claude-opus-4-5-20251101"],
    ["Claude Sonnet 4 (Thinking 32K, 20250514)", "modelsDev", "anthropic/claude-sonnet-4-20250514"],
    ["Trinity Large Thinking", "artificialAnalysis", "trinity-large"],
  ])("puts %s's score on the entry holding %s %s", (name, source, id) => {
    const rating = fixtures.arena.payload.rows.find((row) => row.modelName === name)?.rating
    const entryId = members.find((candidate) =>
      candidate.members.some((member) => member.source === source && member.id === id),
    )?.id
    const scores = all.variants.arena
      .filter((variant) => variant.entryId === entryId)
      .map((variant) => variant.metrics.score)

    expect(rating).toBeDefined()
    expect(entryId).toBeDefined()
    expect(scores).toContain(rating)
  })
})

describe("models.dev listing", () => {
  const all = aggregateModels(allFixtureInputs())
  const listed = (entryId: string) =>
    all.snapshot.variants.modelsDevListing.find((variant) => variant.entryId === entryId)?.metrics

  it("puts a lab's price and context on the entry its catalog model joins", () => {
    expect(listed("claude-opus-4-5")).toEqual({
      inputPricePerMTokens: 5,
      outputPricePerMTokens: 25,
      contextTokens: 200_000,
    })
  })

  it("keeps the vendor prefix on a clashing id instead of reusing a joined entry's id", () => {
    const ids = all.provenance
      .filter((from) =>
        from.members.some((member) =>
          ["moonshotai/kimi-k2", "moonshotai/kimi-k2-instruct"].includes(member.id),
        ),
      )
      .map((from) => from.id)

    expect(ids.toSorted()).toEqual(["kimi-k2-instruct", "moonshotai-kimi-k2"])
    const entryIds = all.snapshot.entries.map((modelEntry) => modelEntry.id)
    expect(new Set(entryIds).size).toBe(entryIds.length)
  })
  it("keeps a model's id when the same source later lists two clashing spellings of another", () => {
    const entryFor = (ids: Array<string>, sourceModelId: string) =>
      aggregateModels({
        metricSources: [namedSource("deepswe", ids)],
        catalog: { fetchedAt: null, version: null, payload: null },
      }).provenance.find((from) => from.members.some((member) => member.id === sourceModelId))?.id

    expect(entryFor(["llama-3.2", "llama-3.2-instruct"], "llama-3.2")).toBe("llama-3-2")
    expect(entryFor(["llama-3.2", "llama-3.2-instruct", "Llama 3", "llama-3"], "llama-3.2")).toBe(
      "llama-3-2",
    )
  })
})

describe("media arenas join their cost boards' models", () => {
  const all = aggregateModels(allFixtureInputs())
  const joined = (id: string) => all.provenance.find((candidate) => candidate.id === id)

  it("keeps DesignArena's Seedream Lite 5.0 id once Artificial Analysis lists it too", () => {
    expect(joined("seedream-lite-5-0")?.members).toEqual([
      { source: "artificialAnalysisImage", id: "Seedream 5.0 Lite" },
      { source: "designArena", id: "Seedream Lite 5.0" },
    ])
    expect(joined("seedream-5-0-lite")).toBeUndefined()
  })

  it("joins HappyHorse-1.1 to Happy Horse 1.1, since only its spacing differs", () => {
    expect(joined("happy-horse-1-1")).toMatchObject({
      joinedBy: "spacing",
      members: [
        { source: "artificialAnalysisVideo", id: "HappyHorse-1.1" },
        { source: "designArenaVideo", id: "Happy Horse 1.1" },
      ],
    })
    expect(joined("happyhorse-1-1")).toBeUndefined()
  })

  it("files Nano Banana 2 Lite under the Gemini name it gives in brackets", () => {
    expect(joined("gemini-3-1-flash-lite-image")?.members).toContainEqual({
      source: "artificialAnalysisImage",
      id: "Gemini 3.1 Flash Lite Image",
    })
  })

  it("leaves names spaced differently apart when one source lists two of them", () => {
    const { provenance: apart } = aggregateModels({
      metricSources: [
        namedSource("designArenaVideo", ["Happy Horse 9", "Happyhorse 9"]),
        namedSource("artificialAnalysisVideo", ["HappyHorse-9"]),
      ],
      catalog: { fetchedAt: null, version: null, payload: null },
    })

    expect(apart.every((candidate) => candidate.joinedBy !== "spacing")).toBe(true)
  })
})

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

/** One line per entry, so a rule change diffs as exactly the entries it touched. */
function snapshotText({ snapshot: result, provenance: sources }: Derivation) {
  const lines = result.entries.map((modelEntry, index) => {
    const from = sources[index]
    const variantsOf = (source: "deepswe" | "artificialAnalysis") =>
      result.variants[source]
        .filter((variant) => variant.entryId === modelEntry.id)
        .map((variant) => `${variant.mode}/${variant.level}${variant.refused ? "!" : ""}`)

    return JSON.stringify({
      ...modelEntry,
      logo: modelEntry.vendor != null && modelEntry.vendor in result.logos,
      metadataFrom: from.metadataFrom,
      vendorRule: from.vendorRule,
      creator: from.creator,
      joinedBy: from.joinedBy,
      members: from.members.map((member) => `${member.source}:${member.id}`),
      deepswe: variantsOf("deepswe"),
      artificialAnalysis: variantsOf("artificialAnalysis"),
    })
  })

  return `${lines.join("\n")}\n`
}

describe("speech to text joins its models' other sources", () => {
  const all = aggregateModels(allFixtureInputs()).snapshot
  const entryOf = (source: "artificialAnalysis" | "artificialAnalysisSpeechToText", id: string) =>
    all.variants[source].find((variant) => variant.entryId === id)?.entryId

  it('files AA\'s "Gemini 2.5 Lite" transcription under Gemini 2.5 Flash-Lite', () => {
    expect(entryOf("artificialAnalysisSpeechToText", "gemini-2-5-flash-lite")).toBeDefined()
    expect(entryOf("artificialAnalysis", "gemini-2-5-flash-lite")).toBeDefined()
    expect(all.entries.some((candidate) => candidate.id === "gemini-2-5-lite")).toBe(false)
  })

  it("files Deepgram's Nova under Deepgram, not Amazon's Nova", () => {
    expect(all.entries.find((candidate) => candidate.id === "deepgram-nova-3")?.vendor).toBe(
      "deepgram",
    )
  })
})

function unlabeledRun(row: MetricRow) {
  return row.mode !== "off" && row.level === "unknown"
}
