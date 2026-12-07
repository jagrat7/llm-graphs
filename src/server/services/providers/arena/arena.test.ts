import { fc, it } from "@fast-check/vitest"
import { describe, expect, vi, afterEach } from "vitest"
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
