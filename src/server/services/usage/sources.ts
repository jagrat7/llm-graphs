import { OpenRouterUsage } from "./open-router/open-router"
import { BlueskyMentions, HackerNewsMentions } from "./mentions/mentions"
import { T3CodeUsage } from "./t3-code/t3-code"
import type { UsageSource } from "./usage.types"
import { VercelUsage } from "./vercel/vercel"

/**
 * Register a usage source once here, in the order the page lists them; reading, caching,
 * matching, ranking and the combined board follow.
 */
export const USAGE_SOURCES: ReadonlyArray<UsageSource<unknown>> = [
  new OpenRouterUsage(),
  new VercelUsage(),
  new T3CodeUsage(),
  new BlueskyMentions(),
  new HackerNewsMentions(),
]
