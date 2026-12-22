import { EVERYDAY_PHRASES } from "../usage/mentions/mentions"
import type { DiscoveryModel } from "./discovery"

/**
 * A model as people talk about it. The boards list one several times, as "GPT-6.3 Astra" for each
 * way it was run, and in names nobody types, as "GPT-Live-1.2 Astra, high".
 */
export type Release = {
  key: string
  /** What posts call it: "Opus 5.6" for Claude Opus 5.6. A search for it finds the full name too. */
  says: string
  /** Whether posts using those words mean it: "Muse Video 2" does, "Studio" or "Step 5" don't. */
  telling: boolean
  /** The entry its posts are filed under. */
  model: DiscoveryModel
  /** Every entry with its name, that one included. */
  entries: ReadonlyArray<DiscoveryModel>
}

const sayingOf = (name: string) =>
  name
    .replace(/\s*\([^)]*\)/g, "")
    .replace(/,\s*(?:minimal|low|medium|high|xhigh|max)$/i, "")
    .trim()
    .replace(/^Claude\s+(?=\p{L})/u, "")

const keyOf = (text: string) =>
  text
    .toLowerCase()
    .replaceAll(/[\s_-]+/g, " ")
    .trim()

/** When a model came out, or else when OpenRouter first listed it. */
export const knownDate = (model: DiscoveryModel) => model.releaseDate ?? model.listedAt ?? ""

/** A dated entry before one without a date, then the shorter id. */
function filesBefore(left: DiscoveryModel, right: DiscoveryModel) {
  const [dated, otherDated] = [knownDate(left) !== "", knownDate(right) !== ""]
  return dated === otherDated ? left.id.length < right.id.length : dated
}

const escaped = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)

/** Whether `longer` is a further version of `key`, as "muse image 2" is of "muse image". */
export const extendsKey = (longer: string, key: string) => longer.startsWith(`${key} `)

/** The releases behind the boards' entries, and which of them a post talks about. */
export function releasesOf(models: ReadonlyArray<DiscoveryModel>) {
  const byKey = new Map<string, Release>()
  for (const model of models) {
    const says = sayingOf(model.name)
    const key = keyOf(says)
    const held = byKey.get(key)
    const telling = key.includes(" ") && !EVERYDAY_PHRASES.has(key)
    const entries = [...(held?.entries ?? []), model]
    const filed = held && !filesBefore(model, held.model) ? held.model : model
    byKey.set(key, { key, says: held?.says ?? says, telling, model: filed, entries })
  }
  const all = [...byKey.values()]

  // Longest first, so "Muse Image 2" isn't read as "Muse Image".
  const names = all
    .filter((release) => release.telling)
    .map((release) => escaped(release.key))
    .toSorted((left, right) => right.length - left.length)
  const mention = new RegExp(String.raw`(?<![a-z\d])(?:${names.join("|")})(?![a-z\d]|\.\d)`, "gu")

  return {
    all,
    /**
     * The other releases a post found for `model` names, each a rival for the credit. A name that
     * starts the model's, or a longer one in the text, is short for it.
     */
    rivals(text: string, model: DiscoveryModel): Array<DiscoveryModel> {
      const own = keyOf(sayingOf(model.name))
      const named = names.length > 0 ? new Set(keyOf(text).match(mention)) : new Set<string>()
      return [...named].flatMap((key) => {
        const rival = byKey.get(key)
        const short = [own, ...named].some((other) => extendsKey(other, key))
        return rival && key !== own && !short ? [rival.model] : []
      })
    },
  }
}

export type Releases = ReturnType<typeof releasesOf>
