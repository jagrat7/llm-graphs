import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"
import {
  DESIGN_ARENA_IMAGE,
  DESIGN_ARENA_TTS,
  DESIGN_ARENA_VIDEO,
  DesignArenaProvider,
  designArenaModel,
  parseDesignArenaPage,
} from "./design-arena"

const BOARDS = [DESIGN_ARENA_IMAGE, DESIGN_ARENA_VIDEO, DESIGN_ARENA_TTS]
const BROKEN_SCRIPTS = [
  `<script>self.__next_f.push([1,"oops)</script>`,
  `<script>self.__next_f.push(oops</script>`,
  `<script>console.log(1)</script>`,
]
const CREATORS: Record<string, string | null> = {
  openai: "OpenAI",
  klingai: "Kling",
  fal: null,
  "": null,
  "acme-lab": "acme-lab",
}

/** Flight data cut into script chunks at any points, with unreadable scripts among them. */
function page(text: string, cuts: Array<number>, broken: Array<[number, string]>) {
  const points = [...new Set(cuts.map((cut) => cut % (text.length + 1)))].toSorted(
    (left, right) => left - right,
  )
  const ends = [...points, text.length]
  const scripts = [0, ...points].map(
    (start, index) =>
      `<script>self.__next_f.push(${JSON.stringify([1, text.slice(start, ends[index])])})</script>`,
  )
  for (const [at, script] of broken) scripts.splice(at % (scripts.length + 1), 0, script)
  return scripts.join("")
}

function flight(boards: Array<unknown>, registry: Record<string, unknown>) {
  return `1f:${JSON.stringify({ boards, subcategoryBoards: [], registry: { models: registry } })}\n`
}

const cents = (max: number) => fc.integer({ min: 0, max }).map((value) => value / 100)

const boardRow = fc.record({
  modelId: fc.stringMatching(/^[a-z][a-z0-9.-]{0,11}$/),
  kind: fc.constantFrom("valid", "valid", "valid", "unlisted", "invalid", "badRegistry"),
  elo: fc.integer({ min: 1, max: 300_000 }).map((value) => value / 100),
  battles: fc.integer({ min: 1, max: 100_000 }),
  winRate: cents(10_000),
  btStdErr: fc.option(
    fc.integer({ min: 1, max: 5000 }).map((value) => value / 100),
    {
      nil: null,
    },
  ),
  avgGenerationTimeMs: fc.option(fc.integer({ min: 1, max: 1_000_000 }), { nil: null }),
  avgCostUsd: fc.option(cents(1000), { nil: null }),
  displayName: fc.constantFrom(
    "GPT Image 2.6 Sunburst (quality: max, complexity: high)",
    "p-image-ideogram (very_low)",
    "Gemini 2.0 Flash Image Gen (Preview)",
    "HeyGen Video 1.0 (1080p, Ultraquality)",
    "Kling O3 (Omni)",
    "Seedream 5.5",
  ),
  provider: fc.constantFrom("openai", "klingai", "fal", "", "acme-lab"),
})

describe("parseDesignArenaPage", () => {
  it.prop({
    board: fc.constantFrom(...BOARDS),
    rows: fc.uniqueArray(boardRow, { selector: (row) => row.modelId, minLength: 1, maxLength: 8 }),
    targetFirst: fc.boolean(),
    cuts: fc.array(fc.nat(), { maxLength: 8 }),
    broken: fc.array(fc.tuple(fc.nat(), fc.constantFrom(...BROKEN_SCRIPTS)), { maxLength: 3 }),
  })(
    "reads the asked board's rows wherever the stream is cut, dropping unlisted and malformed ones",
    ({ board, rows, targetFirst, cuts, broken }) => {
      const registry: Record<string, unknown> = { decoy_: { displayName: "Decoy", provider: null } }
      for (const row of rows) {
        if (row.kind === "badRegistry") registry[row.modelId] = { displayName: 42 }
        else if (row.kind !== "unlisted") {
          registry[row.modelId] = { displayName: row.displayName, provider: row.provider || null }
        }
      }
      const target = {
        arenaType: "models",
        category: board.board,
        data: rows.map(({ kind, displayName: _name, provider: _provider, ...row }) =>
          kind === "invalid" ? { ...row, elo: -row.elo } : row,
        ),
        metadata: { lastUpdateTime: "2026-11-25T08:16:54Z" },
      }
      const decoys = BOARDS.filter((other) => other !== board).map((other) => ({
        arenaType: "models",
        category: other.board,
        data: [{ modelId: "decoy_", battles: 1, winRate: 50, elo: 1000 }],
      }))
      const html = page(
        flight(targetFirst ? [target, ...decoys] : [...decoys, target], registry),
        cuts,
        broken,
      )
      const valid = rows.filter((row) => row.kind === "valid")

      if (valid.length === 0) {
        expect(() => parseDesignArenaPage(html, board.board)).toThrow("no parseable rows")
        return
      }
      const payload = parseDesignArenaPage(html, board.board)
      const provider = new DesignArenaProvider(board)
      const metricRows = provider.toMetricRows(payload)

      expect(payload.dropped.map((row) => row.id)).toEqual(
        rows.filter((row) => row.kind !== "valid").map((row) => row.modelId),
      )
      expect(metricRows.map((row) => row.rawId)).toEqual(valid.map((row) => row.modelId))
      metricRows.forEach((metricRow, index) => {
        const row = valid[index]
        const { name, configuration } = designArenaModel(row.displayName)
        expect(metricRow).toMatchObject({
          sourceModelId: name,
          mode: "off",
          level: "default",
          metadata: { name, creator: CREATORS[row.provider], releaseDate: null },
        })
        expect(metricRow.configuration).toBe(configuration ?? undefined)
        expect(metricRow.metrics).toEqual({
          score: row.elo,
          ...(board.priced === false ? {} : { costPerTask: row.avgCostUsd }),
          durationSeconds: row.avgGenerationTimeMs == null ? null : row.avgGenerationTimeMs / 1000,
          votes: row.battles,
        })
        expect(metricRow.measurements?.score?.interval).toEqual(
          row.btStdErr == null
            ? undefined
            : { low: row.elo - row.btStdErr, high: row.elo + row.btStdErr },
        )
      })
    },
  )

  it.prop({ board: fc.constantFrom(...BOARDS), cuts: fc.array(fc.nat(), { maxLength: 4 }) })(
    "fails when the page no longer carries the asked board",
    ({ board, cuts }) => {
      const others = BOARDS.filter((other) => other !== board).map((other) => ({
        arenaType: "models",
        category: other.board,
        data: [{ modelId: "kling-v4", battles: 1, winRate: 50, elo: 1000 }],
      }))
      const html = page(flight(others, { "kling-v4": { displayName: "Kling 4.0" } }), cuts, [])

      expect(() => parseDesignArenaPage(html, board.board)).toThrow(
        `DesignArena ${board.board} board missing`,
      )
    },
  )
})

const anyCase = (words: ReadonlyArray<string>) =>
  fc
    .tuple(fc.constantFrom(...words), fc.array(fc.boolean(), { minLength: 12, maxLength: 12 }))
    .map(([word, upper]) =>
      word.replaceAll(/./g, (char, index) => (upper[index] ? char.toUpperCase() : char)),
    )

const KNOWN_WORDS = new Set(
  "preview beta experimental pro standard lite cost quality speed ultraquality low medium high auto max".split(
    " ",
  ),
)

const bracket = fc.oneof(
  anyCase(["low", "medium", "high", "very_low", "very low", "very_high", "auto", "max"]).map(
    (inside) => ({
      inside,
      stage: false,
      configuration: `quality ${inside.replace("_", " ").toLowerCase()}`,
    }),
  ),
  anyCase(["preview", "beta", "experimental", "pro", "standard", "lite"]).map((inside) => ({
    inside,
    stage: true,
    configuration: null,
  })),
  fc
    .array(fc.tuple(fc.stringMatching(/^[A-Za-z]{1,8}$/), fc.stringMatching(/^[a-z0-9]{1,6}$/)), {
      minLength: 1,
      maxLength: 3,
    })
    .map((pairs) => ({
      inside: pairs.map(([key, value]) => `${key}: ${value}`).join(", "),
      stage: false,
      configuration: pairs.map(([key, value]) => `${key} ${value}`).join(", "),
    })),
  fc
    .array(fc.constantFrom("720p", "1080p", "Speed", "Cost", "Quality", "Ultraquality"), {
      minLength: 1,
      maxLength: 3,
    })
    .map((settings) => ({
      inside: settings.join(", "),
      stage: false,
      configuration: settings.join(", ").toLowerCase(),
    })),
  fc
    .stringMatching(/^[A-Z][a-z]{2,8}$/)
    .filter((word) => !KNOWN_WORDS.has(word.toLowerCase()))
    .map((inside) => ({ inside, stage: false, configuration: null })),
)

describe("designArenaModel", () => {
  const base = fc.stringMatching(/^[A-Z][\w.-]{0,10}(?: [\w.-]{1,8}){0,3}$/)

  it.prop([base])("leaves a name without a bracket as it is", (name) => {
    expect(designArenaModel(name)).toEqual({ name, configuration: null })
  })

  it.prop([base, bracket])(
    "keeps a release stage in the name and splits settings off as the configuration",
    (name, { inside, stage, configuration }) => {
      expect(designArenaModel(`${name} (${inside})`)).toEqual({
        name: stage ? `${name} ${inside}` : name,
        configuration,
      })
    },
  )
})
