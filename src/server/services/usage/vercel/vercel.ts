import { z } from "zod"

import { DAY_MS, HOUR_MS, USAGE_WINDOW_DAYS, VERCEL_USAGE_KEY } from "#/packages/contracts"

import { fetchOk } from "../../providers/utils"
import type { UsageBoard, UsageCategory, UsageSource } from "../usage.types"

const EXPORT = "https://vercel.com/api/ai/leaderboard-export"
/** The last this-many days, today included. */
const REQUESTED_DAYS = 61

/** Each modality's board: what the export counts there, and the category and unit it fills. */
const MODALITIES = {
  text: { metric: "tokens", category: null, unit: "tokenShare" },
  image: { metric: "imageCount", category: "image", unit: "generationShare" },
  video: { metric: "videoCount", category: "video", unit: "generationShare" },
} as const satisfies Record<
  string,
  { metric: string; category: UsageCategory | null; unit: UsageBoard["unit"] }
>

export type VercelModality = keyof typeof MODALITIES

const ORDER: Array<VercelModality> = ["text", "image", "video"]

const exportSchema = z.object({
  rows: z.array(
    z.object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      name: z.string().min(1),
      metric: z.string(),
      share_percent: z.number().finite(),
    }),
  ),
})

/** One model's share of one day's total, in %. */
export type VercelRow = { date: string; name: string; share: number }

export type VercelPayload = Record<VercelModality, Array<VercelRow>>

/** The models outside a day's top ten, which the export lists as one row. */
const OTHER = "other"

/** The rows of one modality's metric in an export response, each share held to [0, 100]. */
export function parseVercelExport(body: unknown, modality: VercelModality): Array<VercelRow> {
  const { metric } = MODALITIES[modality]
  return exportSchema
    .parse(body)
    .rows.filter((row) => row.metric === metric)
    .map(({ date, name, share_percent }) => ({
      date,
      name: name.trim(),
      share: Math.min(100, Math.max(0, share_percent)),
    }))
}

/**
 * A modality's daily board: a model's series is its share on each day the export lists it and
 * null on the days it doesn't, and its value is the mean share over the board's last
 * `USAGE_WINDOW_DAYS` days, counting a day it isn't listed as 0. "Other" is part of each day's
 * total, which the shares already measure against, but not a row. Null without any model rows.
 */
export function vercelBoard(
  rows: ReadonlyArray<VercelRow>,
  modality: VercelModality,
): UsageBoard | null {
  const models = rows.filter((row) => row.name.toLowerCase() !== OTHER)
  const days = [...new Set(models.map((row) => row.date))].toSorted()
  if (days.length === 0) return null

  const at = new Map(days.map((day, index) => [day, index]))
  const series = new Map<string, Array<number | null>>()
  for (const { date, name, share } of models) {
    const held = series.get(name) ?? days.map(() => null)
    const day = at.get(date)!
    held[day] = Math.min(100, (held[day] ?? 0) + share)
    series.set(name, held)
  }

  const recent = days.map((_, day) => day).slice(-USAGE_WINDOW_DAYS)
  const { category, unit } = MODALITIES[modality]
  return {
    source: "vercel",
    kind: "api",
    category,
    unit,
    cadence: "day",
    days,
    window: { from: days[recent[0]], to: days[recent.at(-1)!] },
    asOf: days.at(-1)!,
    rows: [...series]
      .map(([name, values]) => ({
        id: name,
        name,
        maker: null,
        value: recent.reduce((sum, day) => sum + (values[day] ?? 0), 0) / recent.length,
        series: values,
      }))
      .filter((row) => row.value > 0)
      .toSorted((left, right) => right.value - left.value),
  }
}

function isoDay(time: number) {
  return new Date(time).toISOString().slice(0, 10)
}

export class VercelUsage implements UsageSource<VercelPayload> {
  readonly name = "vercel"
  readonly displayName = "Vercel"
  readonly href = "https://vercel.com/ai-gateway/leaderboards"
  readonly kind = "api"
  readonly cacheKey = VERCEL_USAGE_KEY
  readonly refreshWindowMs = 6 * HOUR_MS

  attribution() {
    return "Vercel AI Gateway, CC BY 4.0"
  }

  boards(payload: VercelPayload) {
    return ORDER.flatMap((modality) => {
      const board = vercelBoard(payload[modality], modality)
      return board ? [board] : []
    })
  }

  validatePayload(payload: VercelPayload) {
    if (payload.text.length === 0) throw new Error("Vercel AI Gateway returned no text usage")
  }

  async fetchPayload(): Promise<VercelPayload> {
    const now = Date.now()
    const from = isoDay(now - (REQUESTED_DAYS - 1) * DAY_MS)
    const to = isoDay(now)
    const [text, image, video] = await Promise.all(
      ORDER.map(async (modality) => {
        const url = `${EXPORT}?format=json&dataset=models&modality=${modality}&from=${from}&to=${to}`
        const response = await fetchOk("Vercel AI Gateway", url, { timeoutMs: 30_000 })
        return parseVercelExport(await response.json(), modality)
      }),
    )
    return { text, image, video }
  }
}
