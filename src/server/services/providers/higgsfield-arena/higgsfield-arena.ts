import { z } from "zod"
import { MetricProvider } from "../metric-provider"
import { describeMetrics, fetchOk, parseRows } from "../utils"
import type {
  MetricReaders,
  MetricRow,
  MetricSource,
  ProviderName,
  SourceCategory,
  SourcePayload,
} from "../provider.types"
import { sourceCacheKey } from "#/packages/contracts"

export type HiggsfieldArenaBoard = {
  readonly name: ProviderName
  readonly apiCategory: string
  readonly displayName: string
  readonly category: SourceCategory
  readonly compares: string
  readonly reasons?: boolean
}

export const HIGGSFIELD_ARENA_IMAGE: HiggsfieldArenaBoard = {
  name: "higgsfieldArenaImage",
  apiCategory: "image",
  displayName: "Higgsfield Arena Image",
  category: "image",
  compares: "images",
}

export const HIGGSFIELD_ARENA_VIDEO: HiggsfieldArenaBoard = {
  name: "higgsfieldArenaVideo",
  apiCategory: "video",
  displayName: "Higgsfield Arena Video",
  category: "video",
  compares: "videos",
}

export const HIGGSFIELD_ARENA_TEXT: HiggsfieldArenaBoard = {
  name: "higgsfieldArenaText",
  apiCategory: "llm",
  displayName: "Higgsfield Arena Text",
  category: "preference",
  compares: "replies",
  reasons: true,
}

const API = "https://fnf-api-gw.higgsfield.ai/fnf-arena/leaderboard"
const PAGE = "https://higgsfield.ai/arena"
const CREATORS: Record<string, string> = {
  openai: "OpenAI",
  google: "Google",
  anthropic: "Anthropic",
  xai: "xAI",
  meta: "Meta",
  deepseek: "DeepSeek",
  moonshot: "Moonshot AI",
  zai: "Z.ai",
  qwen: "Alibaba",
  wan: "Alibaba",
  bytedance: "ByteDance",
  minimax: "MiniMax",
  higgsfield: "Higgsfield",
  recraft: "Recraft",
  ideogram: "Ideogram",
  flux: "Black Forest Labs",
  kling: "Kling",
  lightricks: "Lightricks",
  pixverse: "PixVerse",
  sandai: "Sand AI",
  thinkingmachines: "Thinking Machines",
}
const CLAUDE_WITHOUT_PREFIX = /^(?:opus|sonnet|haiku|fable)\b/i
const OFFICIAL_NAMES: Record<string, string> = { "Nano Banana Pro": "Gemini 3 Pro Image" }

const rowSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1),
  provider: z
    .string()
    .nullish()
    .transform((value) => value?.trim() || null),
  rank: z.number().int().positive().nullable(),
  released_on: z.iso.date().nullish(),
  win_rate: z.number().min(0).max(1),
  rating: z.number().positive(),
  ci_low: z.number().nullish(),
  ci_high: z.number().nullish(),
  votes: z.number().int().positive(),
  hidden: z.boolean().nullish(),
})
export type HiggsfieldArenaRow = z.infer<typeof rowSchema> & { updatedAt: string }
export type HiggsfieldArenaPayload = SourcePayload<HiggsfieldArenaRow>

const boardSchema = z.object({
  updated_at: z.string().min(1),
  models: z.array(z.unknown()).min(1),
})

export function parseHiggsfieldArena(body: unknown): HiggsfieldArenaPayload {
  const board = boardSchema.parse(body)
  const payload = parseRows("Higgsfield Arena", board.models, rowSchema, "id")
  return {
    rows: payload.rows
      .filter((row) => !row.hidden)
      .map((row) => ({ ...row, updatedAt: board.updated_at })),
    dropped: payload.dropped,
  }
}

export function higgsfieldModelName(name: string, provider: string | null) {
  if (provider === "anthropic" && CLAUDE_WITHOUT_PREFIX.test(name)) return `Claude ${name}`
  return OFFICIAL_NAMES[name] ?? name
}

export class HiggsfieldArenaProvider
  extends MetricProvider<HiggsfieldArenaRow>
  implements MetricSource<HiggsfieldArenaPayload, HiggsfieldArenaRow>
{
  readonly name: ProviderName
  readonly displayName: string
  readonly href = PAGE
  readonly abbreviation = "HF"
  readonly publisher = "Higgsfield"
  readonly category: SourceCategory
  readonly summary: string
  readonly cacheKey: string
  readonly refreshWindowMs = 6 * 60 * 60 * 1000
  readonly metrics: MetricReaders<HiggsfieldArenaRow>

  constructor(private readonly board: HiggsfieldArenaBoard = HIGGSFIELD_ARENA_IMAGE) {
    super()
    this.name = board.name
    this.displayName = board.displayName
    this.category = board.category
    this.summary = `Ratings from blind, side-by-side human votes between ${board.compares} two anonymous models made from the same prompt.`
    this.cacheKey = sourceCacheKey(`higgsfieldArena:${board.apiCategory}:v1`)
    this.metrics = {
      score: {
        read: (row) => row.rating,
        presentation: { label: "Preference rating", unit: "points", format: "number" },
        note: `Higgsfield Arena ${board.apiCategory} board; blind human preference, not pass rate`,
        describe: (row) => ({
          ...this.describe(row),
          ...(row.ci_low != null && row.ci_high != null && row.ci_low <= row.ci_high
            ? { interval: { low: row.ci_low, high: row.ci_high } }
            : {}),
        }),
      },
      votes: {
        read: (row) => row.votes,
        presentation: { label: "Vote count", unit: "votes", format: "integer" },
        note: "Votes for this Higgsfield Arena model; evidence volume, not model quality",
      },
    }
  }
  private describe(row: HiggsfieldArenaRow) {
    const rank = row.rank == null ? "" : ` · rank ${row.rank}`
    return {
      label: this.displayName,
      updatedAt: row.updatedAt,
      detail: `${this.displayName} · ${row.votes.toLocaleString("en-US")} votes · ${Math.round(row.win_rate * 1000) / 10}% won${rank}`,
    }
  }
  toMetricRows(payload: HiggsfieldArenaPayload): Array<MetricRow> {
    return payload.rows.map((row) => {
      const name = higgsfieldModelName(row.name, row.provider)
      return {
        sourceModelId: name,
        rawId: row.id,
        ...(this.board.reasons
          ? { mode: "unknown" as const, level: "unknown", configurationKnown: false as const }
          : { mode: "off" as const, level: "default" }),
        metrics: this.readMetrics(row),
        measurements: describeMetrics(this.metrics, row),
        metadata: {
          name,
          creator: row.provider ? (CREATORS[row.provider] ?? row.provider) : null,
          releaseDate: row.released_on ?? null,
        },
        effortConflict: null,
      }
    })
  }
  async fetchPayload(): Promise<HiggsfieldArenaPayload> {
    const url = `${API}?category=${this.board.apiCategory}`
    const response = await fetchOk(this.displayName, url, { timeoutMs: 20_000 })
    return parseHiggsfieldArena(await response.json())
  }
}
