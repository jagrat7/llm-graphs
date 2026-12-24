import { describe, expect } from "vitest"
import { fc, it } from "@fast-check/vitest"
import { FrontierCodeProvider, parseFrontierCodeFeed } from "./frontier-code"

/** Names as the feed prints them, the id each joins under, and its lab. */
const MODELS = [
  ["Claude Opus 5.5", "claude-opus-5-5", "Anthropic"],
  ["GPT-6.1 Sol", "gpt-6-1-sol", "OpenAI"],
  ["SWE-1.7", "swe-1-7", "Cognition"],
  ["Kimi K3", "kimi-k3", "Moonshot AI"],
  ["Grok 4.7", "grok-4-7", "xAI"],
  ["Nimbus 2", "nimbus-2", null],
] as const

/** Harness ids the feed uses, and the leaderboard's label for each. */
const HARNESSES = [
  ["claude-code", "Claude Code"],
  ["codex", "Codex"],
  ["devin-cli", "Devin CLI"],
  ["grok-build", "Grok Build"],
  ["new-agent", "new-agent"],
] as const

/** Effort words the feed lists; `na` means it doesn't report one. */
const EFFORTS = [
  ["low", "on", "low"],
  ["high", "on", "high"],
  ["xhigh", "on", "xhigh"],
  ["max", "on", "max"],
  ["none", "off", "unknown"],
  ["na", "unknown", "unknown"],
] as const

/** What the feed holds for one model at one effort. */
const result = fc.oneof(
  fc.record({
    kind: fc.constant("measured" as const),
    score: fc.integer({ min: 0, max: 10_000 }),
    cost: fc.option(fc.integer({ min: 0, max: 5_000 }), { nil: null }),
  }),
  fc.constant({ kind: "missing" as const }),
  fc.record({
    kind: fc.constant("out of range" as const),
    score: fc.double({ min: 1.0001, max: 10, noNaN: true }),
  }),
)

const listing = fc.record({
  model: fc.constantFrom(...MODELS),
  harness: fc.option(fc.constantFrom(...HARNESSES), { nil: undefined }),
  efforts: fc.uniqueArray(fc.tuple(fc.constantFrom(...EFFORTS), result), {
    maxLength: 4,
    selector: ([effort]) => effort[0],
  }),
})
type Listing = typeof listing extends fc.Arbitrary<infer T> ? T : never

function measurements(score: number, cost: number | null) {
  return {
    correct: 0.497,
    new_score: score,
    tokens: 41233,
    cost,
    duration_min: null,
    tool_calls: null,
    ote: null,
    flagged_rate: 0.0152,
  }
}

function feed(listings: Array<Listing>, models = listings.map((entry) => entry.model[0])) {
  return {
    models,
    harness: Object.fromEntries(
      listings.flatMap((entry) => (entry.harness ? [[entry.model[0], entry.harness[0]]] : [])),
    ),
    efforts: Object.fromEntries(
      listings.map((entry) => [entry.model[0], entry.efforts.map(([effort]) => effort[0])]),
    ),
    subsets: { main: 132 },
    data: Object.fromEntries(
      listings.map((entry) => [
        entry.model[0],
        Object.fromEntries(
          entry.efforts.flatMap(([effort, published]) =>
            published.kind === "missing"
              ? []
              : [
                  [
                    effort[0],
                    {
                      main:
                        published.kind === "measured"
                          ? measurements(published.score / 10_000, published.cost)
                          : measurements(published.score, 1),
                    },
                  ],
                ],
          ),
        ),
      ]),
    ),
  }
}

const listings = fc.uniqueArray(listing, {
  minLength: 1,
  maxLength: 6,
  selector: (entry) => entry.model[0],
})

describe("FrontierCode feed", () => {
  it.prop([listings])(
    "reads every measured run of a model with a harness, and accounts for every other listing",
    (published) => {
      const runs = published.flatMap((entry) =>
        entry.efforts.map(([effort, measured]) => ({ entry, effort, measured })),
      )
      const valid = runs.filter(
        (run) => run.measured.kind === "measured" && run.entry.harness != null,
      )
      const unlisted = published.filter((entry) => entry.efforts.length === 0)
      if (valid.length === 0) {
        expect(() => parseFrontierCodeFeed(feed(published))).toThrow(/no parseable rows/)
        return
      }
      const payload = parseFrontierCodeFeed(feed(published))

      expect(payload.dropped.map((row) => row.id)).toEqual([
        ...runs
          .filter((run) => !valid.includes(run))
          .map((run) => `${run.entry.model[0]} / ${run.effort[0]}`),
        ...unlisted.map((entry) => entry.model[0]),
      ])
      const rows = new FrontierCodeProvider().toMetricRows(payload)
      expect(rows).toHaveLength(valid.length)
      rows.forEach((row, index) => {
        const { entry, effort, measured } = valid[index]
        if (measured.kind !== "measured") throw new Error("unreachable")
        expect(row).toMatchObject({
          sourceModelId: entry.model[1],
          rawId: `${entry.model[0]} / ${effort[0]}`,
          mode: effort[1],
          level: effort[2],
          configuration: `${entry.harness![1]} · FrontierCode 2.0`,
          metrics: {
            score: expect.closeTo(measured.score / 100),
            costPerTask: measured.cost,
            outputTokensPerTask: 41233,
          },
          metadata: { name: entry.model[0], creator: entry.model[2] },
        })
        expect(row.configurationKnown).toBe(effort[1] === "unknown" ? false : undefined)
      })
    },
  )

  it.prop([listings, fc.nat()])(
    "refuses a model with runs listed twice, before reading any measurement",
    (published, at) => {
      const withRuns = published.filter((entry) => entry.efforts.length > 0)
      fc.pre(withRuns.length > 0)
      const models = published.map((entry) => entry.model[0])
      const twice = withRuns[at % withRuns.length].model[0]

      expect(() => parseFrontierCodeFeed(feed(published, [...models, twice]))).toThrow(/duplicate/)
    },
  )

  it.prop([listings, fc.constantFrom("diamond", "hard", "Main")])(
    "refuses a feed whose main task set is gone",
    (published, subset) => {
      expect(() =>
        parseFrontierCodeFeed({ ...feed(published), subsets: { [subset]: 40 } }),
      ).toThrow()
    },
  )
})
