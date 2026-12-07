import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"
import { LiveCodeBenchProvider, parseLiveCodeBenchFeed } from "./live-code-bench"

const QUESTIONS = 454
const IN_WINDOW = Date.parse("2024-09-01")
const DATE_MARKS = [Date.parse("2024-08-01"), Date.parse("2025-05-01")]

type Performance = {
  model: string
  question_id: string
  platform: string
  date: number
  difficulty: string
  "pass@1": unknown
}

/** One feed where every model answers the same 454 questions, with the given pass@1 per model. */
function feed(passRates: Array<Array<number>>) {
  const models = passRates.map((_, index) => ({
    model_name: `model-${index}`,
    model_repr: `Model ${index}`,
  }))
  const performances: Array<Performance> = models.flatMap((model, index) =>
    passRates[index].map((passRate, question) => ({
      model: model.model_repr,
      question_id: `problem-${question}`,
      platform: question % 2 === 0 ? "leetcode" : "atcoder",
      date: IN_WINDOW + question,
      difficulty: question % 3 === 0 ? "hard" : "easy",
      "pass@1": passRate,
    })),
  )
  return { models, date_marks: DATE_MARKS, performances }
}

const passRates = (models: { minLength: number; maxLength: number }) =>
  fc.array(
    fc.array(fc.integer({ min: 0, max: 100 }), { minLength: QUESTIONS, maxLength: QUESTIONS }),
    models,
  )

it.prop(
  {
    rates: passRates({ minLength: 1, maxLength: 3 }),
    order: fc.array(fc.nat(), { minLength: 1, maxLength: 20 }),
    stray: fc.array(fc.double({ min: -50, max: 500 }), { maxLength: 3 }),
  },
  { numRuns: 30 },
)(
  "scores each model by its mean pass@1 over the pinned window, in any order of results",
  ({ rates, order, stray }) => {
    const raw = feed(rates)
    // Results outside the window aren't read, even malformed ones.
    for (const value of stray) {
      raw.performances.push({ ...raw.performances[0], date: DATE_MARKS[1] + 1, "pass@1": value })
    }
    for (const [index, swap] of order.entries()) {
      const at = index % raw.performances.length
      const to = swap % raw.performances.length
      ;[raw.performances[at], raw.performances[to]] = [raw.performances[to], raw.performances[at]]
    }
    const payload = parseLiveCodeBenchFeed(raw)

    expect(payload.dropped).toEqual([])
    expect(payload.rows.map((row) => row.model_repr)).toEqual(raw.models.map((m) => m.model_repr))
    payload.rows.forEach((row, index) => {
      const mean = rates[index].reduce((sum, rate) => sum + rate, 0) / QUESTIONS
      expect(Math.abs(row.score - mean)).toBeLessThanOrEqual(0.05 + 1e-9)
      expect(Math.round(row.score * 10) / 10).toBe(row.score)
      expect(row.questions).toBe(QUESTIONS)
    })
  },
)

it.prop(
  {
    rates: passRates({ minLength: 2, maxLength: 3 }),
    broken: fc.nat(),
    question: fc.nat({ max: QUESTIONS - 1 }),
    fault: fc.constantFrom<Array<unknown>>(["missing"], [101], [-1], ["n/a"], [null]),
  },
  { numRuns: 30 },
)(
  "drops the whole model when any problem in the window is missing or invalid",
  ({ rates, broken, question, fault: [fault] }) => {
    const raw = feed(rates)
    const model = broken % rates.length
    const at = model * QUESTIONS + question
    if (fault === "missing") raw.performances.splice(at, 1)
    else raw.performances[at] = { ...raw.performances[at], "pass@1": fault }
    const payload = parseLiveCodeBenchFeed(raw)

    expect(payload.dropped.map((row) => row.id)).toEqual([`Model ${model}`])
    expect(payload.rows.map((row) => row.model_repr)).toEqual(
      raw.models.map((m) => m.model_repr).filter((name) => name !== `Model ${model}`),
    )
  },
)

it.prop(
  {
    rates: passRates({ minLength: 2, maxLength: 2 }),
    pick: fc.nat(),
    change: fc.constantFrom("duplicate problem", "duplicate model", "difficulty", "date", "window"),
  },
  { numRuns: 30 },
)(
  "refuses duplicate identities, conflicting questions and a moved window",
  ({ rates, pick, change }) => {
    const raw = feed(rates)
    const at = pick % raw.performances.length
    const performance = raw.performances[at]
    const errors = {
      "duplicate problem": /duplicate problem/,
      "duplicate model": /duplicate model/,
      difficulty: /conflicting question/,
      date: /conflicting question/,
      window: /window missing/,
    }
    if (change === "duplicate problem") raw.performances.push({ ...performance, "pass@1": 101 })
    if (change === "duplicate model") raw.models.push({ ...raw.models[pick % 2] })
    if (change === "difficulty") {
      raw.performances[at] = {
        ...performance,
        difficulty: performance.difficulty === "hard" ? "medium" : "hard",
      }
    }
    if (change === "date") raw.performances[at] = { ...performance, date: performance.date + 1000 }
    if (change === "window") raw.date_marks = [DATE_MARKS[pick % 2]]

    expect(() => parseLiveCodeBenchFeed(raw)).toThrow(errors[change])
  },
)

const EFFORTS = { low: "Low", medium: "Med", high: "High" } as const

it.prop({
  base: fc
    .stringMatching(/^[a-z][a-z0-9.-]{0,12}[a-z0-9]$/)
    .filter((base) => !["deepseek-chat", "deepseek-reasoner"].includes(base)),
  suffix: fc.constantFrom(null, "nothink", "low", "medium", "high"),
  label: fc.constantFrom(null, "Thinking", "low", "medium", "high"),
})(
  "reads reasoning from the model id and label, and flags a pair that disagree",
  ({ base, suffix, label }) => {
    const modelName =
      suffix === null ? base : suffix === "nothink" ? `${base}_nothink` : `${base}__${suffix}`
    const labelText =
      label === null ? "" : label === "Thinking" ? " (Thinking)" : ` (${EFFORTS[label]})`
    const [row] = new LiveCodeBenchProvider().toMetricRows({
      dropped: [],
      rows: [
        { model_name: modelName, model_repr: `Model${labelText}`, score: 50, questions: QUESTIONS },
      ],
    })
    const off = suffix === "nothink"
    const suffixLevel = off ? null : suffix
    const labelLevel = label === "Thinking" ? null : label
    const conflict =
      (off && label !== null) ||
      (suffixLevel !== null && labelLevel !== null && suffixLevel !== labelLevel)

    expect(row.sourceModelId).toBe(base)
    expect(row.metadata?.name).toBe("Model")
    expect(row.mode).toBe(off ? "off" : suffix !== null || label !== null ? "on" : "unknown")
    expect(row.level).toBe(suffixLevel ?? labelLevel ?? "unknown")
    expect(row.effortConflict != null).toBe(conflict)
    if (conflict || row.level === "unknown") expect(row.configurationKnown).toBe(false)
  },
)

it("names DeepSeek's endpoint aliases by the versioned model they published", () => {
  const [reasoner] = new LiveCodeBenchProvider().toMetricRows({
    dropped: [],
    rows: [
      {
        model_name: "deepseek-reasoner",
        model_repr: "DeepSeek-R1-0528",
        score: 73.1,
        questions: QUESTIONS,
      },
    ],
  })

  expect(reasoner).toMatchObject({ mode: "unknown", sourceModelId: "DeepSeek-R1-0528" })
})
