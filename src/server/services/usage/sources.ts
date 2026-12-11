import { OpenRouterUsage } from "./open-router/open-router"
import { HuggingFaceUsage } from "./hugging-face/hugging-face"
import { BlueskyMentions, HackerNewsMentions } from "./mentions/mentions"
import type { UsageSource } from "./usage.types"
import { VercelUsage } from "./vercel/vercel"

/**
 * Register a usage source once here, in the order the page lists them; reading, caching,
 * matching, ranking and the combined board follow.
 */
export const USAGE_SOURCES: ReadonlyArray<UsageSource<unknown>> = [
  new OpenRouterUsage(),
  new VercelUsage(),
  new HuggingFaceUsage(),
  new BlueskyMentions(),
  new HackerNewsMentions(),
]
