import { INSTRUCT_WORDS, trailingDateLength } from "../providers/utils"

/**
 * Step 1 of the match key, and the spelling entry ids use: lowercase, `.` `_` `:` as `-`, and
 * nothing up to the last `/`. `openai/gpt-5.5` becomes `gpt-5-5`.
 */
export function normalizeId(id: string) {
  return (id.split("/").at(-1) ?? id)
    .toLowerCase()
    .replaceAll(/[._:\s]+/g, "-")
    .replaceAll(/-+/g, "-")
    .replaceAll(/^-|-$/g, "")
}

export function firstWord(id: string) {
  return normalizeId(id).split("-")[0]
}

export type MatchContext = {
  /** Hosting-provider prefixes to drop, longest first. */
  hostPrefixes: ReadonlyArray<ReadonlyArray<string>>
}

/**
 * A host slug is dropped as a prefix only when no catalog model id starts with it, so
 * `databricks-gpt-5-6-terra` loses `databricks` while `mistral-large` keeps `mistral`.
 */
export function buildMatchContext(
  hostSlugs: ReadonlyArray<string>,
  catalogIds: ReadonlyArray<string>,
): MatchContext {
  const catalog = catalogIds.map((id) => normalizeId(id))
  const hostPrefixes = hostSlugs
    .map((slug) => normalizeId(slug))
    .filter(
      (host) => host.length > 0 && !catalog.some((id) => id === host || id.startsWith(`${host}-`)),
    )
    .map((host) => host.split("-"))
    .toSorted((left, right) => right.length - left.length)

  return { hostPrefixes }
}

function startsWithWords(words: ReadonlyArray<string>, prefix: ReadonlyArray<string>) {
  return prefix.every((word, index) => words[index] === word)
}

/** Steps 1–4: normalize, collapse a doubled first word, drop a host prefix and Instruct words. */
export function matchWords(id: string, context: MatchContext) {
  let words = normalizeId(id).split("-").filter(Boolean)

  if (words.length > 1 && words[0] === words[1]) words = words.slice(1)

  const host = context.hostPrefixes.find(
    (prefix) => words.length > prefix.length && startsWithWords(words, prefix),
  )
  if (host) words = words.slice(host.length)

  const kept = words.filter((word) => !INSTRUCT_WORDS.has(word))

  return kept.length > 0 ? kept : words
}

function hasDigit(word: string) {
  return /\d/.test(word)
}

/**
 * Step 5: words may appear in any order, but words with digits keep theirs, so
 * `claude-4-5-haiku` = `claude-haiku-4-5` while `gpt-5` ≠ `gpt-5-5`.
 */
export function keyOfWords(words: ReadonlyArray<string>) {
  const named = words.filter((word) => !hasDigit(word)).toSorted()
  const numbered = words.filter((word) => hasDigit(word))

  return `${named.join("-")}|${numbered.join("-")}`
}

/**
 * The key with adjacent wordy words run together, so a name's spacing doesn't count:
 * `happyhorse-1-1` and `happy-horse-1-1` share one. Words with digits keep their breaks.
 */
export function spacingKeyOfWords(words: ReadonlyArray<string>) {
  const runs: Array<string> = []
  let named = false
  for (const word of words) {
    if (named && !hasDigit(word)) runs[runs.length - 1] += word
    else runs.push(word)
    named = !hasDigit(word)
  }
  return keyOfWords(runs)
}

const NO_HOSTS: MatchContext = { hostPrefixes: [] }

/**
 * The keys a name or id matches under, strictest first: as is, without word breaks, undated.
 * With `distinctDates`, the undated key says whether the text had a date, so a dated build meets
 * an undated spelling but never a build with another date, as the aggregator's date pairing.
 */
function keysOf(text: string, distinctDates: boolean, side: "entry" | "outside") {
  const words = matchWords(text, NO_HOSTS)
  const dated = words.length > 1 ? trailingDateLength(words) : 0
  const undated = keyOfWords(dated > 0 ? words.slice(0, -dated) : words)
  const held = side === "entry" ? dated > 0 : dated === 0
  return [
    keyOfWords(words),
    spacingKeyOfWords(words),
    distinctDates ? `${held ? "dated" : "undated"}:${undated}` : undated,
  ]
}

/** The snapshot date a name or id ends with, as the aggregator pairs dates by it, or null. */
export function snapshotDate(text: string) {
  const words = matchWords(text, NO_HOSTS)
  const dated = words.length > 1 ? trailingDateLength(words) : 0
  return dated > 0 ? words.slice(-dated).join("-") : null
}

/** A model's key under its source's name, so two sources' spellings of one model meet. */
export function nameKey(name: string) {
  return keyOfWords(matchWords(name, NO_HOSTS))
}

/** An id for a model the snapshot doesn't list, made from a name as entry ids are spelled. */
export function nameId(name: string) {
  return normalizeId(name.replaceAll(/[^\p{L}\p{N}._:\s-]+/gu, "-"))
}

/**
 * Finds the entry an outside name or id stands for, by either: under the aggregator's match keys
 * first, then without word breaks, then without a snapshot date. A key two entries share matches
 * neither. With `distinctDates`, two different dates never match; without `undated`, a dated
 * name only matches the same date.
 */
export function entryMatcher<Entry extends { id: string; name: string }>(
  entries: ReadonlyArray<Entry>,
  { distinctDates = false, undated = true } = {},
) {
  const tiers = (undated ? [0, 1, 2] : [0, 1]).map(() => new Map<string, Entry | null>())
  for (const entry of entries) {
    for (const text of [entry.id, entry.name]) {
      keysOf(text, distinctDates, "entry").forEach((key, tier) => {
        if (tier >= tiers.length) return
        const held = tiers[tier].get(key)
        tiers[tier].set(key, held === undefined || held?.id === entry.id ? entry : null)
      })
    }
  }

  return (outside: { id: string; name: string }): Entry | null => {
    const keys = [outside.name, outside.id].map((text) => keysOf(text, distinctDates, "outside"))
    for (const [tier, held] of tiers.entries()) {
      for (const key of keys.map((each) => each[tier])) {
        const entry = held.get(key)
        if (entry) return entry
      }
    }
    return null
  }
}
