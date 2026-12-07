import { readFile } from "node:fs/promises"
import { fc, it } from "@fast-check/vitest"
import { describe, expect, vi, afterEach } from "vitest"
import arenaFixture from "../../model-aggregator/fixtures/arena.json"
import { normalizeId } from "../../model-aggregator/match-key"
import { ArenaProvider, parseArenaRecords } from "./arena"

function record(overrides: Record<string, unknown> = {}) {
  return {
    model_name: "Claude Opus 5.5 (High)",
    organization: "anthropic",
    rating: 1500,
    rating_lower: 1490,
    rating_upper: 1510,
    vote_count: 10322,
    rank: 2n,
    category: "overall",
    leaderboard_publish_date: "2026-10-22",
    ...overrides,
  }
}

afterEach(() => vi.unstubAllGlobals())

const ratingTriple = fc.tuple(
  fc.double({ min: 800, max: 1_800, noNaN: true }),
  fc.double({ min: 800, max: 1_800, noNaN: true }),
  fc.double({ min: 800, max: 1_800, noNaN: true }),
)
const organization = fc.option(
  fc.oneof(fc.constantFrom("anthropic", " google ", "", "   "), fc.string()),
)

const overallRecord = fc.record({
  model_name: fc.stringMatching(/^[A-Za-z][\w .-]{0,15}$/),
  organization,
  ratings: ratingTriple,
  vote_count: fc.integer({ min: 1, max: 100_000 }),
  rank: fc.bigInt({ min: 1n, max: 500n }),
  category: fc.constantFrom("overall", "overall", "coding", "math"),
})

const corruption = fc.constantFrom<Record<string, unknown>>(
  { rating: "bad" },
  { rating: null },
  { rating: -1 },
  { vote_count: 0.5 },
  { vote_count: 0 },
  { rank: 9007199254740993n },
  { rank: 0n },
  { leaderboard_publish_date: "2026-02-30" },
  { leaderboard_publish_date: "22/10/2026" },
)

describe("Arena official dataset", () => {
  it.prop([fc.array(overallRecord, { minLength: 1, maxLength: 8 })])(
    "keeps the overall board, scoring a rating only inside its own interval",
    (generated) => {
      const records = generated.map(({ ratings: [rating, lower, upper], ...fields }) =>
        record({ ...fields, rating, rating_lower: lower, rating_upper: upper }),
      )
      const overall = records.filter((candidate) => candidate.category === "overall")
      if (overall.length === 0) {
        expect(() => parseArenaRecords(records)).toThrow("Arena returned no parseable rows")
        return
      }

      const provider = new ArenaProvider()
      const payload = parseArenaRecords(records)
      const rows = provider.toMetricRows(payload)

      expect(payload.dropped).toEqual([])
      expect(payload.rows.map((row) => row.modelName)).toEqual(
        overall.map((candidate) => candidate.model_name.trim()),
      )
      overall.forEach((candidate, index) => {
        const { rating, rating_lower: lower, rating_upper: upper } = candidate
        expect(payload.rows[index].organization).toBe(candidate.organization?.trim() || null)
        expect(rows[index].metrics).toEqual({
          score: lower <= rating && upper >= rating ? rating : null,
          votes: candidate.vote_count,
        })
        expect(rows[index].measurements?.score?.interval).toEqual({ low: lower, high: upper })
      })
    },
  )

  it.prop([fc.array(fc.option(corruption), { minLength: 1, maxLength: 6 })])(
    "drops a malformed overall row by name without losing the rest",
    (corruptions) => {
      const records = corruptions.map((change, index) =>
        record({ model_name: `model ${index}`, ...change }),
      )
      const valid = records.filter((_, index) => corruptions[index] == null)
      if (valid.length === 0) {
        expect(() => parseArenaRecords(records)).toThrow("Arena returned no parseable rows")
        return
      }

      const payload = parseArenaRecords(records)

      expect(payload.rows.map((row) => row.modelName)).toEqual(valid.map((row) => row.model_name))
      expect(payload.dropped.map((row) => row.id)).toEqual(
        records.filter((_, index) => corruptions[index] != null).map((row) => row.model_name),
      )
    },
  )

  it.prop([
    fc.uniqueArray(
      fc
        .date({ min: new Date("2024-01-01"), max: new Date("2027-01-01"), noInvalidDate: true })
        .map((date) => date.toISOString().slice(0, 10)),
      { minLength: 2, maxLength: 4 },
    ),
  ])("refuses an overall snapshot that mixes publish dates", (dates) => {
    const records = dates.map((date, index) =>
      record({ model_name: `model ${index}`, leaderboard_publish_date: date }),
    )

    expect(() => parseArenaRecords(records)).toThrow("Arena latest split mixes publish dates")
  })

  it("decodes the official parquet through fetch and preserves the leading configuration", async () => {
    const bytes = await readFile(new URL("./fixtures/latest.parquet", import.meta.url))
    const fetch = vi.fn(async () => new Response(bytes))
    vi.stubGlobal("fetch", fetch)
    const provider = new ArenaProvider()
    const payload = await provider.fetchPayload()
    provider.validatePayload(payload)
    expect(payload.rows).toHaveLength(418)
    expect(payload.dropped).toEqual([])
    expect(payload.rows.find((row) => row.rank === 1)).toMatchObject({
      modelName: "Gemini 4 Argon (High)",
      rating: 1517.1715740590357,
      votes: 10083,
      publishDate: "2026-10-22",
    })
    expect(
      provider.toMetricRows(payload).find((row) => row.rawId === "Gemini 4 Argon (High)"),
    ).toMatchObject({
      sourceModelId: "Gemini 4 Argon",
      mode: "on",
      level: "high",
      metrics: { score: 1517.1715740590357, votes: 10083 },
    })
    expect(fetch).toHaveBeenCalledOnce()
    expect(fetch).toHaveBeenCalledWith(
      "https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset/resolve/main/text_style_control/latest-00000-of-00001.parquet",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    )
    expect(provider.href).toBe("https://arena.ai/leaderboard/text")
    expect(provider.cacheKey).toBe("llm-scores:source:arena:text-overall-style-control:v5")
  })

  it.each([
    ["Gemini 4 Argon (High)", "gemini-4-argon", "on", "high", undefined],
    ["Muse Spark 1.2 (xHigh)", "muse-spark-1-2", "on", "xhigh", undefined],
    ["Gemini 3 Flash (Minimal)", "gemini-3-flash", "on", "minimal", undefined],
    ["Qwen3.8-Max", "qwen3-8-max", "unknown", "unknown", undefined],
    ["Mistral Medium", "mistral-medium", "unknown", "unknown", undefined],
    ["MiMo-V2-Flash (Thinking)", "mimo-v2-flash", "on", "unknown", undefined],
    ["Grok 4 Fast (Non-Reasoning)", "grok-4-fast", "off", "unknown", undefined],
    ["Qwen3-Next-80B-A3B-Thinking", "qwen3-next-80b-a3b", "on", "unknown", undefined],
    ["Trinity Large Thinking", "trinity-large", "on", "unknown", undefined],
    ["Claude 3.5 Sonnet (20241022)", "claude-3-5-sonnet-20241022", "unknown", "unknown", undefined],
    ["DeepSeek-V3 (0324)", "deepseek-v3-0324", "unknown", "unknown", undefined],
    ["Command A (03-2025)", "command-a-03-2025", "unknown", "unknown", undefined],
    ["Qwen3-Max (2025-09-23)", "qwen3-max-2025-09-23", "unknown", "unknown", undefined],
    [
      "Phi-3 Mini 4K Instruct (June 2024)",
      "phi-3-mini-4k-instruct-june-2024",
      "unknown",
      "unknown",
      undefined,
    ],
    ["Command R+ (08-2024)", "command-r-plus-08-2024", "unknown", "unknown", undefined],
    [
      "Reka Flash 21B (Online, 20240226)",
      "reka-flash-21b-online-20240226",
      "unknown",
      "unknown",
      undefined,
    ],
    ["Grok 4.20 Beta (Reasoning, 0309)", "grok-4-20-beta-0309", "on", "unknown", undefined],
    [
      "Gemini 2.5 Flash-Lite Preview (Non-Thinking, 09-2025)",
      "gemini-2-5-flash-lite-preview-09-2025",
      "off",
      "unknown",
      undefined,
    ],
    [
      "Claude Sonnet 4 (Thinking 32K, 20250514)",
      "claude-sonnet-4-20250514",
      "on",
      "32k",
      undefined,
    ],
    [
      "Claude Opus 4.5 (High, 32K, 20251101)",
      "claude-opus-4-5-20251101",
      "on",
      "high",
      "32K thinking budget",
    ],
  ])("reads the published name %s as %s %s/%s", (name, id, mode, level, configuration) => {
    const published = arenaFixture.payload.rows.filter((row) => row.modelName === name)
    expect(published).toHaveLength(1)
    const [row] = new ArenaProvider().toMetricRows({ rows: published, dropped: [] })
    expect(normalizeId(row.sourceModelId)).toBe(id)
    expect(row).toMatchObject({ mode, level, rawId: name, metadata: { name } })
    expect(row.configuration).toBe(configuration)
    expect(row.configurationKnown).toBe(
      mode === "unknown" || level === "unknown" ? false : undefined,
    )
  })

  it.prop(
    [
      fc.oneof(
        fc.string(),
        fc.uint8Array({ maxLength: 512 }),
        fc
          .uint8Array({ maxLength: 512 })
          .map((bytes) => new Uint8Array([...bytes, 80, 65, 82, 49])),
        fc.string().map((text) => `PAR1${text}PAR1`),
      ),
    ],
    { numRuns: 50 },
  )("reports any response that isn't a readable parquet file", async (body) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(body)),
    )
    await expect(new ArenaProvider().fetchPayload()).rejects.toThrow(
      "Arena Text returned an unreadable parquet file",
    )
  })
})
