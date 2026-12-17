import { entryMatcher, normalizeId } from "../model-aggregator/match-key"
import { trailingDateLength } from "../providers/utils"
import type { UsageCatalog } from "./usage.types"

export { nameId, nameKey } from "../model-aggregator/match-key"

/**
 * The snapshot date or build a name ends with, such as `1017` in "DeepSeek V4.1 Flash 1017", and
 * the name without it.
 */
export function splitVersion(name: string) {
  const words = name.trim().split(/\s+/)
  const last = words.at(-1) ?? ""
  if (words.length < 2 || !/^\d{4}(\d{4})?$/.test(last)) return { name: name.trim(), version: null }
  if (trailingDateLength(normalizeId(name).split("-")) !== 1) {
    return { name: name.trim(), version: null }
  }
  return { name: words.slice(0, -1).join(" "), version: last }
}

/** Finds the app's model for a source's row, by its name or its id. */
export function catalogMatcher(catalog: UsageCatalog) {
  return entryMatcher(catalog.entries)
}
