import { z } from "zod"

import { HOUR_MS, T3_CODE_USAGE_KEY } from "#/packages/contracts"

import { fetchOk } from "../../providers/utils"
import type { UsageBoard, UsageSource } from "../usage.types"

const FEED_URL = "https://mypriors.com/api/v1/benchmarks/t3-usage-share"

/** The feed gives its window only in prose, as "(2026-01-01 to 2026-01-30)". */
const WINDOW = /(\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})/

const feedSchema = z.object({
  description: z.string(),
  unit: z.literal("percent"),
  updated: z.iso.date(),
  scores: z
    .array(
      z.object({
        model: z.string().trim().min(1),
        name: z.string().trim().min(1),
        score: z.number().min(0).max(100),
      }),
    )
    .min(1),
})

const windowSchema = z
  .object({ from: z.iso.date(), to: z.iso.date() })
  .refine(({ from, to }) => from <= to)

export type T3CodePayload = {
  window: UsageBoard["window"]
  asOf: string
  shares: Array<{ id: string; name: string; share: number }>
}

/**
 * Each model's share of T3 Code's turns. The feed's notes also carry turn counts, which are left
 * out: Slopalytics scales every day to the same total, so they are not volumes.
 */
export function parseT3CodeFeed(body: unknown): T3CodePayload {
  const { description, updated, scores } = feedSchema.parse(body)
  const [, from, to] = WINDOW.exec(description) ?? []
  return {
    window: windowSchema.parse({ from, to }),
    asOf: updated,
    shares: scores.map(({ model, name, score }) => ({ id: model, name, share: score })),
  }
}

export class T3CodeUsage implements UsageSource<T3CodePayload> {
  readonly name = "t3Code"
  readonly displayName = "T3 Code"
  readonly href = "https://mypriors.com/benchmarks/t3-usage-share"
  readonly kind = "api"
  readonly cacheKey = T3_CODE_USAGE_KEY
  readonly refreshWindowMs = 6 * HOUR_MS

  attribution() {
    return "T3 Code data via Slopalytics and Priors"
  }

  boards({ window, asOf, shares }: T3CodePayload): Array<UsageBoard> {
    return [
      {
        source: this.name,
        kind: this.kind,
        category: null,
        unit: "turnShare",
        cadence: null,
        days: [],
        window,
        asOf,
        rows: shares.map(({ id, name, share }) => ({ id, name, maker: null, value: share })),
      },
    ]
  }

  async fetchPayload() {
    const response = await fetchOk("Priors", FEED_URL, { timeoutMs: 20_000 })
    return parseT3CodeFeed(await response.json())
  }
}
