import { DAY_MS, MENTIONS_AT_ONCE, NEW_MODEL_MS } from "#/packages/contracts"

import { EVERYDAY_PHRASES } from "../usage/mentions/mentions"
import type { DiscoveryModel } from "./discovery"

/** When a model came out, or else when OpenRouter first listed it. */
export const knownDate = (model: DiscoveryModel) => model.releaseDate ?? model.listedAt ?? ""

/** The arenas date few of the media models they rank, so one without a date may be new. */
function mayBeNew(model: DiscoveryModel, now: number) {
  const age = now - Date.parse(knownDate(model))
  return Number.isNaN(age) ? model.makes != null : age >= 0 && age <= NEW_MODEL_MS
}

/**
 * What posts call a model. They say "Opus 5.6" more often than "Claude Opus 5.6", and a search for
 * the short name finds both.
 */
export const phraseOf = (name: string) =>
  name
    .replace(/\s*\([^)]*\)/g, "")
    .trim()
    .replace(/^Claude\s+(?=\p{L})/u, "")

/** Whether posts using these words mean the model: "Muse Video 2" does, "Studio" or "Step 5" don't. */
const isTelling = (phrase: string) =>
  /[\s-]/.test(phrase) && !EVERYDAY_PHRASES.has(phrase.toLowerCase().replaceAll("-", " "))

/**
 * The new models people post about, most mentioned first by `count`, then newest. One model stands
 * for all that share a name. A search for "Muse Image" also finds "Muse Image 2", so a name's count
 * leaves out the longer names it starts.
 */
export async function trendingModels(
  models: ReadonlyArray<DiscoveryModel>,
  now: number,
  count: (phrase: string) => Promise<number>,
): Promise<Array<DiscoveryModel>> {
  const byPhrase = new Map<string, DiscoveryModel>()
  for (const model of models) {
    const phrase = phraseOf(model.name)
    if (!mayBeNew(model, now) || !isTelling(phrase)) continue
    const held = byPhrase.get(phrase.toLowerCase())
    if (!held || model.id.length < held.id.length) byPhrase.set(phrase.toLowerCase(), model)
  }

  const found = new Map<string, number>()
  const queue = [...byPhrase]
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [key, model] = next
      found.set(key, await count(phraseOf(model.name)))
    }
  }
  await Promise.all(Array.from({ length: MENTIONS_AT_ONCE }, worker))

  const own = new Map<string, number>()
  for (const key of [...byPhrase.keys()].toSorted((a, b) => b.length - a.length)) {
    const longer = [...own].filter(([other]) => other.startsWith(`${key} `))
    const shared = longer.reduce((sum, [, posts]) => sum + posts, 0)
    own.set(key, Math.max(0, (found.get(key) ?? 0) - shared))
  }

  return [...byPhrase]
    .toSorted(
      ([a, left], [b, right]) =>
        (own.get(b) ?? 0) - (own.get(a) ?? 0) || knownDate(right).localeCompare(knownDate(left)),
    )
    .map(([, model]) => model)
}

/** What posts showing each kind of output say. Several take turns, one a day. */
const WORDINGS: Record<NonNullable<DiscoveryModel["makes"]> | "text", ReadonlyArray<string>> = {
  text: [
    '("built with" OR "made with" OR "tool calls")',
    '(one-shot OR "wrote" OR "poem" OR "short story")',
    "prompt",
  ],
  image: ['(prompt OR "made with" OR generated)'],
  video: ['(prompt OR "made with" OR generated)'],
  "text-to-speech": ["(voice OR narration OR listen)"],
  "speech-to-speech": ['("voice mode" OR conversation OR demo)'],
  "speech-to-text": ["(transcript OR transcribed OR captions)"],
}

export function wordingFor(model: DiscoveryModel, now: number) {
  const wordings = WORDINGS[model.makes ?? "text"]
  return wordings[Math.floor(now / DAY_MS) % wordings.length]
}
