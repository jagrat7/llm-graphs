import { z } from "zod"

import { env } from "#/env"
import { DAY_MS, OPENROUTER_USAGE_KEY, USAGE_WINDOW_DAYS } from "#/packages/contracts"

import { fetchOk, parseRows } from "../../providers/utils"
import type { UsageBoard, UsageCategory, UsageRow, UsageSource } from "../usage.types"

const DISPLAY_NAME = "OpenRouter"
const RANKINGS_URL = "https://openrouter.ai/api/v1/datasets/rankings-daily"
const MODELS_URL = "https://openrouter.ai/api/v1/models"
const REQUEST_TIMEOUT_MS = 20_000
const DAILY_DAYS = 61
const WEEKLY_WEEKS = 14
const WEEK_DAYS = 7
/** OpenRouter's name for the board of coding traffic. */
const CODING_CATEGORY = "programming"
const OTHER = "other"

const rankingRowSchema = z.object({
  date: z.iso.date(),
  model_permaslug: z.string().regex(/^(?:other|[^\s/:]+\/[^\s/:]+(?::[^\s/:]+)?)$/),
  total_tokens: z.string().regex(/^\d+$/).transform(Number).pipe(z.number()),
})

const rankingsSchema = z.object({
  data: z.array(z.unknown()),
  meta: z.object({
    as_of: z.iso.datetime({ offset: true }),
    start_date: z.iso.date(),
    end_date: z.iso.date(),
  }),
})

const modelsSchema = z.object({ data: z.array(z.unknown()) })

const modelSchema = z.object({
  id: z.string().min(1),
  canonical_slug: z.string().min(1),
  name: z.string().trim().min(1),
})

/** One request's rows, with the model slugs as OpenRouter sends them (`:free` and all). */
export type OpenRouterRanking = {
  asOf: string
  endDate: string
  rows: Array<{ date: string; slug: string; tokens: number }>
}

export type OpenRouterPayload = {
  daily: OpenRouterRanking
  coding: OpenRouterRanking
  /** The model's name by its slug without a variant, for the models the rankings list. */
  names: Record<string, string>
}

/** A slug without its `:free` or `:nitro` variant, which is the same model. */
function baseSlug(slug: string) {
  return slug.split(":")[0]
}

function dateAt(timestamp: number, days: number) {
  return new Date(timestamp + days * DAY_MS).toISOString().slice(0, 10)
}

/** "Vendor: Model (free)" as the model's own name. */
export function modelName(name: string) {
  return name.replace(/^[^:]+: /, "").replace(/ \((?:TEE|batch|free)\)$/, "")
}

/** A name for a model OpenRouter no longer lists: its slug without the vendor or snapshot date. */
function slugName(slug: string) {
  return (slug.split("/")[1] ?? slug)
    .replace(/-\d{8}$/, "")
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ")
}

export function parseOpenRouterRanking(raw: unknown): OpenRouterRanking {
  const { data, meta } = rankingsSchema.parse(raw)
  const { rows } = parseRows(DISPLAY_NAME, data, rankingRowSchema, "model_permaslug")
  return {
    asOf: meta.as_of,
    endDate: meta.end_date,
    rows: rows.map((row) => ({
      date: row.date,
      slug: row.model_permaslug,
      tokens: row.total_tokens,
    })),
  }
}

/** Each listed model's name by its slug; a bare entry beats a `:free` or `(TEE)` one. */
export function parseOpenRouterNames(raw: unknown, slugs: ReadonlySet<string>) {
  const { data } = modelsSchema.parse(raw)
  const { rows } = parseRows(DISPLAY_NAME, data, modelSchema, "id")
  const names: Record<string, string> = {}
  const bare = new Set<string>()
  for (const { id, canonical_slug, name } of rows) {
    const slug = baseSlug(canonical_slug)
    if (!slugs.has(slug) || (slug in names && (bare.has(slug) || id.includes(":")))) continue
    names[slug] = modelName(name)
    if (!id.includes(":")) bare.add(slug)
  }
  return names
}

type Cadence = "day" | "week"

/**
 * One board from a ranking: each model's share of every token served on a day (or week), with
 * `other`, the models below the top 50, counted in the total. A week still running is dropped.
 * A model's value is its share of the last 7 days' tokens, or of the last week's; a day or week
 * the model isn't in the top 50 is null in its series.
 */
export function openRouterBoard(
  ranking: OpenRouterRanking,
  names: Readonly<Record<string, string>>,
  { cadence, category }: { cadence: Cadence; category: UsageCategory | null },
): UsageBoard | null {
  const span = cadence === "day" ? 1 : WEEK_DAYS
  const complete = [...new Set(ranking.rows.map((row) => row.date))]
    .filter((date) => dateAt(Date.parse(date), span - 1) <= ranking.endDate)
    .toSorted()
  const days = complete.slice(-(cadence === "day" ? DAILY_DAYS : WEEKLY_WEEKS))
  if (days.length === 0) return null

  const at = new Map(days.map((day, index) => [day, index]))
  const totals = days.map(() => 0)
  const tokensBy = new Map<string, Array<number | null>>()
  for (const { date, slug, tokens } of ranking.rows) {
    const day = at.get(date)
    if (day == null) continue
    totals[day] += tokens
    if (slug === OTHER) continue
    const key = baseSlug(slug)
    const held = tokensBy.get(key) ?? days.map(() => null)
    held[day] = (held[day] ?? 0) + tokens
    tokensBy.set(key, held)
  }

  const recent = days.map((_, day) => day).slice(cadence === "day" ? -USAGE_WINDOW_DAYS : -1)
  const recentTotal = recent.reduce((sum, day) => sum + totals[day], 0)
  const rows = [...tokensBy].flatMap(([slug, tokens]): Array<UsageRow> => {
    const recentTokens = recent.reduce((sum, day) => sum + (tokens[day] ?? 0), 0)
    if (recentTokens === 0) return []
    return [
      {
        id: slug,
        name: names[slug] ?? slugName(slug),
        maker: slug.split("/")[0],
        value: (recentTokens / recentTotal) * 100,
        series: tokens.map((count, day) =>
          count == null || count === 0 ? null : (count / totals[day]) * 100,
        ),
        tokens,
      },
    ]
  })

  return {
    source: "openRouter",
    kind: "api",
    category,
    unit: "tokenShare",
    cadence,
    days,
    window: {
      from: days[recent[0]],
      to:
        cadence === "day" ? days[recent.at(-1)!] : dateAt(Date.parse(days.at(-1)!), WEEK_DAYS - 1),
    },
    asOf: ranking.asOf.slice(0, 10),
    rows: rows.toSorted((left, right) => right.value - left.value),
  }
}

async function fetchRanking(
  key: string,
  params: Record<string, string>,
  startDate: string,
  endDate: string,
) {
  const query = new URLSearchParams({ ...params, start_date: startDate, end_date: endDate })
  const response = await fetchOk(DISPLAY_NAME, `${RANKINGS_URL}?${query}`, {
    timeoutMs: REQUEST_TIMEOUT_MS,
    headers: { Authorization: `Bearer ${key}` },
  })
  return parseOpenRouterRanking(await response.json())
}

export class OpenRouterUsage implements UsageSource<OpenRouterPayload> {
  readonly name = "openRouter"
  readonly displayName = DISPLAY_NAME
  readonly href = "https://openrouter.ai/rankings"
  readonly kind = "api"
  readonly cacheKey = OPENROUTER_USAGE_KEY
  readonly refreshWindowMs = DAY_MS

  attribution(asOf: string) {
    return `Source: OpenRouter (openrouter.ai/rankings), as of ${asOf}`
  }

  async fetchPayload(): Promise<OpenRouterPayload> {
    const key = env.OPENROUTER_API_KEY
    if (!key) throw new Error("OPENROUTER_API_KEY is not configured")

    const now = Date.now()
    const yesterday = dateAt(now, -1)
    const [daily, coding, names] = await Promise.all([
      fetchRanking(key, { period: "day" }, dateAt(now, -DAILY_DAYS), yesterday),
      fetchRanking(
        key,
        { period: "week", category: CODING_CATEGORY },
        dateAt(now, -(WEEKLY_WEEKS + 1) * WEEK_DAYS),
        yesterday,
      ),
      fetchOk(`${DISPLAY_NAME} models`, MODELS_URL, { timeoutMs: REQUEST_TIMEOUT_MS })
        .then((response) => response.json())
        .catch(() => null),
    ])

    const slugs = new Set([...daily.rows, ...coding.rows].map((row) => baseSlug(row.slug)))
    return {
      daily,
      coding,
      names: names == null ? {} : parseOpenRouterNames(names, slugs),
    }
  }

  boards({ daily, coding, names }: OpenRouterPayload) {
    return [
      openRouterBoard(daily, names, { cadence: "day", category: null }),
      openRouterBoard(coding, names, { cadence: "week", category: "coding" }),
    ].flatMap((board) => (board == null ? [] : [board]))
  }
}
