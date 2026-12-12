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

const API = "https://api.budgetpixel.com/api/v1/public/arena/leaderboard?category=overall"
const PAGE = "https://budgetpixel.com/arena/leaderboard"
/** BudgetPixel's lab names, where they differ from the names other sources give the same lab. */
const CREATORS: Record<string, string> = { Kuaishou: "Kling" }
/** "Ideogram v4.5" is Ideogram 4.5 everywhere else. */
const IDEOGRAM_V = /^(Ideogram) v(\d)/i
/** Names the other arenas spell another way, which model matching can't join on its own. */
const OTHER_SOURCES_NAMES: Record<string, string> = {
  "Grok Imagine Image 2": "Grok Imagine Image 2.0",
  "Muse Image 1.0": "Muse Image",
}

const rowSchema = z.object({
  model_name: z.string().min(1),
  display_name: z.string().trim().min(1),
  maker: z
    .string()
    .nullish()
    .transform((value) => value?.trim() || null),
  released_at: z.iso
    .datetime({ offset: true })
    .nullish()
    .transform((value) => value?.slice(0, 10) ?? null),
  elo: z.number().positive(),
  ci_low: z.number().nullish(),
  ci_high: z.number().nullish(),
  votes: z.number().int().nonnegative(),
  win_rate: z.number().min(0).max(1),
  rank: z.number().int().positive().nullish(),
  median_ms: z.number().positive().nullish(),
  computed_at: z.string().min(1),
})
export type BudgetPixelArenaRow = z.infer<typeof rowSchema>
export type BudgetPixelArenaPayload = SourcePayload<BudgetPixelArenaRow>

const boardSchema = z.object({ rows: z.array(z.unknown()).min(1) })

/**
 * The overall board. A model still collecting its first votes has no rank and a rating that
 * hasn't settled, so it's left out until BudgetPixel ranks it.
 */
export function parseBudgetPixelArena(body: unknown): BudgetPixelArenaPayload {
  const payload = parseRows(
    "BudgetPixel Arena",
    boardSchema.parse(body).rows,
    rowSchema,
    "model_name",
  )
  return { rows: payload.rows.filter((row) => row.rank != null), dropped: payload.dropped }
}

export function budgetPixelModelName(name: string) {
  return OTHER_SOURCES_NAMES[name] ?? name.replace(IDEOGRAM_V, "$1 $2")
}

export class BudgetPixelArenaProvider
  extends MetricProvider<BudgetPixelArenaRow>
  implements MetricSource<BudgetPixelArenaPayload, BudgetPixelArenaRow>
{
  readonly name: ProviderName = "budgetPixelArena"
  readonly displayName = "BudgetPixel Arena"
  readonly href = PAGE
  readonly abbreviation = "BP"
  readonly publisher = "BudgetPixel"
  readonly category: SourceCategory = "image"
  readonly summary =
    "Ratings from blind, side-by-side human votes between images two anonymous models made from the same prompt, Midjourney among them."
  readonly cacheKey = sourceCacheKey("budgetPixelArena:overall:v1")
  readonly refreshWindowMs = 6 * 60 * 60 * 1000
  readonly metrics: MetricReaders<BudgetPixelArenaRow> = {
    score: {
      read: (row) => row.elo,
      presentation: { label: "Preference rating", unit: "points", format: "number" },
      note: "BudgetPixel Arena overall board; blind human preference, not pass rate",
      describe: (row) => ({
        ...this.describe(row),
        ...(row.ci_low != null && row.ci_high != null && row.ci_low <= row.ci_high
          ? { interval: { low: row.ci_low, high: row.ci_high } }
          : {}),
      }),
    },
    durationSeconds: {
      read: (row) => (row.median_ms == null ? null : row.median_ms / 1000),
      presentation: { label: "Time per image", unit: "s", format: "number" },
      note: "BudgetPixel Arena; median time to generate one image",
      describe: (row) => this.describe(row),
    },
    votes: {
      read: (row) => row.votes,
      presentation: { label: "Vote count", unit: "votes", format: "integer" },
      note: "Votes for this BudgetPixel Arena model; evidence volume, not model quality",
    },
  }
  private describe(row: BudgetPixelArenaRow) {
    const rank = row.rank == null ? "" : ` · rank ${row.rank}`
    return {
      label: this.displayName,
      updatedAt: row.computed_at,
      detail: `${this.displayName} · ${row.votes.toLocaleString("en-US")} votes · ${Math.round(row.win_rate * 1000) / 10}% won${rank}`,
    }
  }
  toMetricRows(payload: BudgetPixelArenaPayload): Array<MetricRow> {
    return payload.rows.map((row) => {
      const name = budgetPixelModelName(row.display_name)
      return {
        sourceModelId: name,
        rawId: row.model_name,
        // Image models don't reason and have one setting, so there's no effort to tag.
        mode: "off",
        level: "default",
        metrics: this.readMetrics(row),
        measurements: describeMetrics(this.metrics, row),
        metadata: {
          name,
          creator: row.maker ? (CREATORS[row.maker] ?? row.maker) : null,
          releaseDate: row.released_at,
        },
        effortConflict: null,
      }
    })
  }
  async fetchPayload(): Promise<BudgetPixelArenaPayload> {
    const response = await fetchOk(this.displayName, API, { timeoutMs: 20_000 })
    return parseBudgetPixelArena(await response.json())
  }
}
