import { describe, expect } from "vitest"
import { fc, it } from "@fast-check/vitest"
import { ARCPrizeProvider, parseARCPrizeFeed } from "./arc-prize"

/** Model ids as ARC Prize spells them, the id each joins under, and its display name. */
const MODELS = [
  ["claude-opus-4-6", "claude-opus-4-6", "Claude Opus 4.6"],
  ["openai-gpt-6-1-sol", "gpt-6-1-sol", "GPT-6.1 Sol"],
  ["anthropic-claude-fable-5", "claude-fable-5", "Claude Fable 5"],
  ["xai-grok-4.7", "grok-4-7", "Grok 4.7"],
  ["gemini-3-deep-think", "gemini-3-deep-think", "Gemini 3 Deep Think (Preview)"],
] as const

const EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const

const setting = fc.record({
  effort: fc.option(fc.constantFrom(...EFFORTS), { nil: undefined }),
  budget: fc.option(fc.constantFrom("8K", "32k", "120K"), { nil: undefined }),
  thinking: fc.boolean(),
  capitalised: fc.boolean(),
  provisional: fc.boolean(),
  host: fc.constantFrom(undefined, "bedrock", "openrouter"),
})
type Setting = typeof setting extends fc.Arbitrary<infer T> ? T : never

const evaluation = fc.record({
  model: fc.constantFrom(...MODELS),
  type: fc.constantFrom("CoT", "Base LLM"),
  setting,
  score: fc.integer({ min: 0, max: 10_000 }),
  cost: fc.option(fc.integer({ min: 0, max: 100_000 }), { nil: null }),
})
type Evaluation = typeof evaluation extends fc.Arbitrary<infer T> ? T : never

/**
 * The id and display name ARC Prize gives one run, such as `-thinking-120K-low-bedrock` and
 * `(120K, Low)`. Its ids put a budget only after `thinking`, and a host after the effort.
 */
function names({ model, setting: chosen }: Evaluation) {
  const { effort, budget, thinking, capitalised, provisional, host } = chosen
  const word = effort && capitalised ? effort[0].toUpperCase() + effort.slice(1) : effort
  const id = [model[0], thinking || budget ? "thinking" : null, budget, effort, host]
    .filter(Boolean)
    .join("-")
  const parameters = [
    thinking ? ["Thinking", budget].filter(Boolean).join(" ") : budget,
    word,
  ].filter(Boolean)
  const label = parameters.length ? `${model[2]} (${parameters.join(", ")})` : model[2]
  return { id, displayName: provisional ? `${label} ²` : label }
}

function published(run: Evaluation) {
  const { id, displayName } = names(run)
  return {
    datasetId: "v2_Semi_Private",
    modelId: id,
    modelDisplayName: displayName,
    modelType: run.type,
    modelReleaseDate: null,
    providerDisplayName: "Lab",
    score: run.score / 10_000,
    costPerTask: run.cost == null ? null : run.cost / 100,
    resultsUrl: "",
    display: true,
  }
}

function feed(evaluations: Array<unknown>, splits: Array<string> = []) {
  return {
    version: "v2",
    generatedAt: "2026-09-30T13:12:37.194Z",
    datasets: [{ id: "v2_Semi_Private" }, ...splits.map((id) => ({ id }))],
    evaluations,
  }
}

/** The mode, level and run setting a reasoning row's display name states. */
function expected({ effort, budget, thinking }: Setting) {
  const stated = effort ?? budget?.toLowerCase()
  const level = stated == null || stated === "none" ? "unknown" : stated
  const mode = effort === "none" ? "off" : "on"
  const runSetting = budget
    ? `${budget.toUpperCase()} token budget`
    : thinking
      ? "thinking, budget unspecified"
      : undefined
  // A budget that is the effort is already the level, so only a budget beside an effort word,
  // or an unstated one, sets the run apart.
  return { mode, level, configuration: budget && !effort ? undefined : runSetting }
}

const evaluations = fc.uniqueArray(evaluation, {
  minLength: 1,
  maxLength: 10,
  selector: (run) => names(run).id,
})

describe("ARC Prize feed", () => {
  it.prop([evaluations])(
    "reads each run's effort and budget apart from its model, and drops a provisional price",
    (runs) => {
      const payload = parseARCPrizeFeed(feed(runs.map(published)))
      const rows = new ARCPrizeProvider().toMetricRows(payload)

      expect(payload.dropped).toEqual([])
      expect(rows.map((row) => row.rawId)).toEqual(runs.map((run) => names(run).id))
      rows.forEach((row, index) => {
        const run = runs[index]
        const reasoning =
          run.type === "CoT"
            ? expected(run.setting)
            : { mode: "off", level: "unknown", configuration: expected(run.setting).configuration }
        expect(row).toMatchObject({
          sourceModelId: run.model[1],
          mode: reasoning.mode,
          level: reasoning.level,
          metrics: {
            score: expect.closeTo(run.score / 100),
            costPerTask: run.setting.provisional || run.cost == null ? null : run.cost / 100,
          },
          // A bare "(Thinking)" names no effort, so it stays in the name.
          metadata: {
            name:
              run.setting.thinking && !run.setting.effort && !run.setting.budget
                ? `${run.model[2]} (Thinking)`
                : run.model[2],
          },
        })
        expect(row.configuration).toBe(reasoning.configuration)
        const unstated =
          run.type === "CoT" && run.setting.effort == null && run.setting.budget == null
        expect(row.configurationKnown).toBe(unstated ? false : undefined)
      })
    },
  )

  it.prop([
    evaluations,
    fc.subarray([
      { display: false },
      { modelType: "Refinement" },
      { modelType: "Custom" },
      { modelType: "CoT + Synthesis" },
      { datasetId: "v2_Private_Eval" },
    ]),
    fc.subarray([{ datasetId: "v2_Public_Eval" }, { score: 1.5 }, { modelDisplayName: "" }]),
  ])(
    "leaves systems and other declared splits out silently, and records malformed runs as dropped",
    (runs, outOfScope, malformed) => {
      const base = published(runs[0])
      const extra = [
        ...outOfScope.map((change, index) => ({ ...base, modelId: `scope-${index}`, ...change })),
        ...malformed.map((change, index) => ({ ...base, modelId: `bad-${index}`, ...change })),
      ]
      const payload = parseARCPrizeFeed(
        feed([...runs.map(published), ...extra], ["v2_Private_Eval"]),
      )

      expect(payload.rows).toHaveLength(runs.length)
      expect(payload.dropped.map((row) => row.id)).toEqual(
        malformed.map((_, index) => `bad-${index}`),
      )
    },
  )

  it.prop([evaluations, fc.nat(), fc.integer({ min: 1, max: 10_000 })])(
    "keeps one copy of a run listed twice, and refuses two runs that disagree",
    (runs, at, change) => {
      const twice = published(runs[at % runs.length])
      const rows = runs.map(published)

      expect(parseARCPrizeFeed(feed([...rows, twice])).rows).toHaveLength(runs.length)
      expect(() =>
        parseARCPrizeFeed(
          feed([
            ...rows,
            { ...twice, score: ((Math.round(twice.score * 10_000) + change) % 10_001) / 10_000 },
          ]),
        ),
      ).toThrow(/conflicting/)
    },
  )

  it.prop([
    evaluations,
    fc.constantFrom({ version: "v3" }, { version: "v1" }, { datasets: [{ id: "v2_Public_Eval" }] }),
  ])("refuses another benchmark version or evaluation split", (runs, change) => {
    expect(() => parseARCPrizeFeed({ ...feed(runs.map(published)), ...change })).toThrow()
  })
})
