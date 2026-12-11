import type { UsageSource } from "./usage.types"

/**
 * Register a usage source once here, in the order the page lists them; reading, caching,
 * matching, ranking and the combined board follow.
 */
export const USAGE_SOURCES: ReadonlyArray<UsageSource<unknown>> = []
