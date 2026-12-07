import { fc, it } from "@fast-check/vitest"
import { afterEach, describe, expect, vi } from "vitest"
import { z } from "zod"

import { METRIC_KEYS, type MetricReaders, type ReasoningMode } from "./provider.types"
import {
  effortOrder,
  fetchOk,
  KNOWN_LEVELS,
  normalizeLevel,
  parseRows,
  readMetrics,
  reasoningFromEffort,
  trailingDateLength,
} from "./utils"

const SEPARATORS = ["", "", "", " ", "-", "_", "  "]

const pad = (value: number) => String(value).padStart(2, "0")

/** Writes a word in any case, with spaces, hyphens or underscores between any of its letters. */
const anySpelling = (word: string) =>
  fc
    .tuple(
      ...word
        .split("")
        .map((letter) =>
          letter === " "
            ? fc.constantFrom(" ", "-", "_", "")
            : fc
                .tuple(fc.boolean(), fc.constantFrom(...SEPARATORS))
                .map(([upper, separator]) => (upper ? letter.toUpperCase() : letter) + separator),
        ),
    )
    .map((letters) => letters.join(""))

/** A known level and a word sources write it as. */
const knownSpellingArb = fc
  .constantFrom<[string, string]>(
    ...KNOWN_LEVELS.map((level): [string, string] => [level, level]),
    ["xhigh", "x high"],
    ["xhigh", "extra high"],
    ["medium", "med"],
  )
  .chain(([level, word]) => anySpelling(word).map((spelling) => ({ level, spelling })))

const blankArb = fc.constantFrom(null, undefined, "", " ", "\t", "  \n ")
const modeArb = fc.constantFrom<ReasoningMode>("on", "off", "unknown")
const budgetArb = fc.nat({ max: 10_000_000 }).map((tokens) => `${tokens}k`)
/** A level word no rule knows, which ranks after every known level and budget. */
const newWordArb = fc
  .stringMatching(/^[a-z]{1,10}( [a-z]{1,8})?$/)
  .filter(
    (word) =>
      ![...KNOWN_LEVELS, "unknown", "none", "off"].includes(normalizeLevel(word)) &&
      !/^\d+k$/.test(normalizeLevel(word)),
  )

describe("normalizeLevel", () => {
  it.prop([knownSpellingArb])("spells a known level one way however it's written", (known) => {
    expect(normalizeLevel(known.spelling)).toBe(known.level)
  })

  it.prop([fc.string()])("is idempotent and leaves no case or word breaks behind", (word) => {
    const level = normalizeLevel(word)

    expect(normalizeLevel(level)).toBe(level)
    expect(level).not.toMatch(/[\s_-]/)
  })
})

describe("reasoningFromEffort", () => {
  it.prop([blankArb, modeArb])(
    "reads no effort as whatever the source says about reasoning",
    (effort, unstated) => {
      expect(reasoningFromEffort(effort, unstated)).toEqual({ mode: unstated, level: "unknown" })
    },
  )

  it.prop([fc.constantFrom("none", "off").chain(anySpelling), modeArb])(
    "reads none or off as non-reasoning, even where the source says the run reasons",
    (effort, unstated) => {
      expect(reasoningFromEffort(effort, unstated)).toEqual({ mode: "off", level: "unknown" })
    },
  )

  it.prop([
    fc.oneof(
      knownSpellingArb.map((known) => known.spelling),
      budgetArb,
      newWordArb,
    ),
    modeArb,
  ])("reads any other effort as reasoning at that level, spelled one way", (effort, unstated) => {
    expect(reasoningFromEffort(effort, unstated)).toEqual({
      mode: "on",
      level: normalizeLevel(effort),
    })
  })
})

describe("effortOrder", () => {
  const levelArb = fc.oneof(
    fc.constantFrom(...KNOWN_LEVELS, "unknown"),
    budgetArb,
    newWordArb,
    fc.string(),
  )

  it.prop([levelArb, levelArb, levelArb])(
    "puts every non-reasoning run before every reasoning run, and runs that don't say last",
    (off, on, unknown) => {
      expect(effortOrder("off", off)).toBeLessThan(effortOrder("on", on))
      expect(effortOrder("on", on)).toBeLessThan(effortOrder("unknown", unknown))
    },
  )

  it.prop([modeArb, budgetArb, budgetArb, newWordArb])(
    "orders known levels low to high, then budgets smallest first, then new words, then unknown",
    (mode, left, right, word) => {
      const ranks = KNOWN_LEVELS.map((level) => effortOrder(mode, level))
      const [small, large] = [left, right].toSorted(
        (a, b) => Number.parseInt(a) - Number.parseInt(b),
      )

      expect(ranks).toEqual(ranks.toSorted((a, b) => a - b))
      expect(new Set(ranks).size).toBe(ranks.length)
      expect(ranks.at(-1)).toBeLessThan(effortOrder(mode, small))
      expect(effortOrder(mode, small)).toBeLessThanOrEqual(effortOrder(mode, large))
      if (small !== large) expect(effortOrder(mode, small)).toBeLessThan(effortOrder(mode, large))
      expect(effortOrder(mode, large)).toBeLessThan(effortOrder(mode, word))
      expect(effortOrder(mode, word)).toBeLessThan(effortOrder(mode, "unknown"))
    },
  )
})

describe("parseRows", () => {
  const schema = z.object({ id: z.string(), score: z.number() })
  const scoreArb = fc.double({ noNaN: true, noDefaultInfinity: true })
  const validArb = fc.record({ id: fc.string(), score: scoreArb })
  const invalidArb = fc.oneof(
    fc.record({ id: fc.string(), score: fc.string() }),
    fc.record({ id: fc.integer(), score: scoreArb }),
    fc.record({ score: scoreArb }),
    fc.constantFrom(null, 42, "row", []),
  )
  const rowsArb = fc.array(
    fc.oneof(
      validArb.map((row) => ({ valid: true, row })),
      invalidArb.map((row) => ({ valid: false, row })),
    ),
  )

  it.prop([rowsArb])(
    "keeps every row that parses in order, records each one that doesn't, and fails only when none parse",
    (rows) => {
      const valid = rows.filter((entry) => entry.valid).map((entry) => entry.row)
      const invalid = rows.filter((entry) => !entry.valid).map((entry) => entry.row)
      const parse = () =>
        parseRows(
          "Source",
          rows.map((entry) => entry.row),
          schema,
          "id",
        )

      if (valid.length === 0) {
        expect(parse).toThrow("Source returned no parseable rows")
        return
      }
      const payload = parse()
      expect(payload.rows).toEqual(valid)
      expect(payload.dropped.map((dropped) => dropped.id)).toEqual(
        invalid.map((row) =>
          row != null && typeof row === "object" && "id" in row && typeof row.id === "string"
            ? row.id
            : null,
        ),
      )
      for (const dropped of payload.dropped) expect(dropped.reason).not.toBe("")
    },
  )
})

describe("readMetrics", () => {
  const valueArb = fc.oneof(
    fc.double(),
    fc.constantFrom(null, Number.NaN, Infinity, -Infinity, -0, 0),
  )

  it.prop([fc.dictionary(fc.constantFrom(...METRIC_KEYS), valueArb)])(
    "passes a finite, non-negative value through and reads anything else as missing",
    (values) => {
      const readers: MetricReaders<null> = Object.fromEntries(
        Object.entries(values).map(([key, value]) => [key, { read: () => value }]),
      )
      const read = readMetrics(readers, null)

      expect(Object.keys(read).toSorted()).toEqual(Object.keys(values).toSorted())
      for (const [key, value] of Object.entries(read)) {
        const given = values[key]
        expect(value).toBe(given != null && Number.isFinite(given) && given >= 0 ? given : null)
      }
    },
  )
})

describe("fetchOk", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.prop([fc.integer({ min: 200, max: 599 }), fc.stringMatching(/^[A-Za-z][\w .]{0,20}$/)])(
    "answers a 2xx response and refuses any other, naming the source and the status",
    async (status, label) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response(null, { status })),
      )
      const request = fetchOk(label, "https://example.test/data", { timeoutMs: 1_000 })

      if (status < 300) expect((await request).status).toBe(status)
      else await expect(request).rejects.toThrow(`${label} returned ${status}`)
    },
  )
})

describe("trailingDateLength", () => {
  const MONTHS = ["jan", "feb", "jun", "june", "sept", "dec"]
  const nameArb = fc.array(fc.constantFrom("gpt", "claude", "sonnet", "flash", "pro", "large"), {
    minLength: 1,
    maxLength: 4,
  })
  const dateArb = fc
    .record({
      year: fc.integer({ min: 2020, max: 2039 }),
      month: fc.integer({ min: 1, max: 12 }),
      day: fc.integer({ min: 1, max: 28 }),
      monthName: fc.constantFrom(...MONTHS),
    })
    .chain(({ year, month, day, monthName }) =>
      fc.constantFrom(
        [`${year}${pad(month)}${pad(day)}`],
        [`${pad(month)}${pad(day)}`],
        [`${String(year).slice(2)}${pad(month)}`],
        [pad(month), pad(day)],
        [pad(month), String(year)],
        [monthName, String(year)],
        [String(year), pad(month), pad(day)],
      ),
    )

  it.prop([nameArb, dateArb])("reads a snapshot date in any format sources use", (name, date) => {
    expect(trailingDateLength([...name, ...date])).toBe(date.length)
    expect(trailingDateLength(name)).toBe(0)
  })

  it.prop([fc.array(fc.oneof(fc.stringMatching(/^\d{1,8}$/), fc.constantFrom(...MONTHS)))])(
    "never reads the whole id as a date",
    (words) => {
      expect(trailingDateLength(words)).toBeLessThanOrEqual(Math.max(0, words.length - 1))
    },
  )
})
