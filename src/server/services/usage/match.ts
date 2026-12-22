import {
  keyOfWords,
  matchWords,
  normalizeId,
  spacingKeyOfWords,
} from "../model-aggregator/match-key"
import { trailingDateLength } from "../providers/utils"
import type { UsageCatalog, UsageRow } from "./usage.types"

type Entry = UsageCatalog["entries"][number]

const NO_HOSTS = { hostPrefixes: [] }

/** The keys a name or id matches under, strictest first: as is, without word breaks, undated. */
function keysOf(text: string) {
  const words = matchWords(text, NO_HOSTS)
  const dated = words.length > 1 ? trailingDateLength(words) : 0
  return [
    keyOfWords(words),
    spacingKeyOfWords(words),
    keyOfWords(dated > 0 ? words.slice(0, -dated) : words),
  ]
}

/** A model's key under its source's name, so two sources' spellings of one model meet. */
export function nameKey(name: string) {
  return keyOfWords(matchWords(name, NO_HOSTS))
}

/** Whether two names are one model's, date included, however they're spaced and punctuated. */
export function sameName(left: string, right: string) {
  const [exact, spaced] = keysOf(nameId(left))
  const [otherExact, otherSpaced] = keysOf(nameId(right))
  return exact === otherExact || spaced === otherSpaced
}

/** An id for a model the app doesn't list, made from the source's name. */
export function nameId(name: string) {
  return normalizeId(name.replaceAll(/[^\p{L}\p{N}._:\s-]+/gu, "-"))
}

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

/**
 * Finds the app's model for a source's row, by its name or its id: under the aggregator's match
 * keys first, then without word breaks, then without a snapshot date. A key two models share
 * matches neither.
 */
export function catalogMatcher(catalog: UsageCatalog) {
  const tiers = [0, 1, 2].map(() => new Map<string, Entry | null>())
  for (const entry of catalog.entries) {
    for (const text of [entry.id, entry.name]) {
      keysOf(text).forEach((key, tier) => {
        const held = tiers[tier].get(key)
        tiers[tier].set(key, held === undefined || held?.id === entry.id ? entry : null)
      })
    }
  }

  return (row: Pick<UsageRow, "id" | "name">): Entry | null => {
    const keys = [keysOf(row.name), keysOf(row.id)]
    for (const [tier, held] of tiers.entries()) {
      for (const key of keys.map((each) => each[tier])) {
        const entry = held.get(key)
        if (entry) return entry
      }
    }
    return null
  }
}
