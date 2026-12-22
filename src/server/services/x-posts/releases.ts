import type { ModelSnapshot } from "../model-aggregator"
import { ProvidersService, type ProviderName } from "../providers"
import { EVERYDAY_PHRASES } from "../usage/mentions/mentions"
import { nameId, sameName } from "../usage/match"
import { matcherFor, vendorTable } from "../usage/view"
import { MEDIA_CATEGORIES, type MediaCategory } from "./examples"
import type { OpenRouterModel } from "./open-router-models"
import type { XPostsPayload } from "./post"

/** One listing of a model: the app's own, or OpenRouter's until a source here has it. */
export type Entry = {
  id: string
  name: string
  vendor: string | null
  releaseDate: string | null
  /** When OpenRouter first listed a model no board or catalog has yet. */
  listedAt?: string
  /** The media it makes, which its posts must show, or null for one that writes. */
  makes: MediaCategory | null
}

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
  model: Entry
  /** Every entry with its name, that one included. */
  entries: ReadonlyArray<Entry>
}

type Board = Pick<ModelSnapshot, "entries" | "logos"> & {
  variants: Record<ProviderName, ReadonlyArray<{ entryId: string }>>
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

const escaped = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)

const extendsKey = (longer: string, key: string) => longer.startsWith(`${key} `)

/** Whether `longer` is a further version of `release`, as Muse Image 2 is of Muse Image. */
export const furtherVersion = (longer: Release, release: Release) =>
  extendsKey(longer.key, release.key)

/**
 * The words of a release's name, for a search that takes them in any order. The first word gets
 * left out where the rest has a point version to tell it by, as in "Astra 6.3" for GPT-6.3 Astra.
 */
export function looseNames({ says }: Release) {
  const words = says.split(/[\s_-]+/)
  const rest = words.slice(1)
  const tells = rest.some((word) => /\d\.\d/.test(word)) && rest.some((word) => !/\d/.test(word))
  return (tells ? [words, rest] : [words]).map((name) => name.join(" "))
}

/** When a model came out, or else when OpenRouter first listed it. */
export const knownDate = (entry: Pick<Entry, "releaseDate" | "listedAt">) =>
  entry.releaseDate ?? entry.listedAt ?? ""

/** A dated entry before one without a date, then the shorter id. */
function filesBefore(left: Entry, right: Entry) {
  const [dated, otherDated] = [knownDate(left) !== "", knownDate(right) !== ""]
  return dated === otherDated ? left.id.length < right.id.length : dated
}

/** What each benchmarked model makes, by the categories of the boards that score it. */
function makesByEntry(variants: Board["variants"]) {
  const scored = new Map<string, Set<string>>()
  for (const name of ProvidersService.names) {
    for (const { entryId } of variants[name]) {
      const categories = scored.get(entryId) ?? new Set()
      // A price listing, which says nothing of what a model makes.
      if (name !== "modelsDevListing") categories.add(ProvidersService.metricSources[name].category)
      scored.set(entryId, categories)
    }
  }
  return new Map(
    [...scored].map(([id, categories]) => {
      // A language model such as Gemini is scored on speech boards too, and its posts aren't
      // transcripts or voice calls, so those count only for a model scored nowhere else.
      const speechOnly = [...categories].every((category) => category.startsWith("speech-to-"))
      const makes = MEDIA_CATEGORIES.find(
        (kind) => categories.has(kind) && (speechOnly || !kind.startsWith("speech-to-")),
      )
      return [id, makes ?? null] as const
    }),
  )
}

/** The releases behind the entries, longest names read first, and which of them a text names. */
function grouped(entries: ReadonlyArray<Entry>) {
  const byKey = new Map<string, Release>()
  for (const entry of entries) {
    const says = sayingOf(entry.name)
    const key = keyOf(says)
    const held = byKey.get(key)
    const telling = key.includes(" ") && !EVERYDAY_PHRASES.has(key)
    const model = held && !filesBefore(entry, held.model) ? held.model : entry
    byKey.set(key, {
      key,
      says: held?.says ?? says,
      telling,
      model,
      entries: [...(held?.entries ?? []), entry],
    })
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
    rivals: (text: string, entry: Entry): Array<Entry> => {
      const own = keyOf(sayingOf(entry.name))
      const named = names.length > 0 ? new Set(keyOf(text).match(mention)) : new Set<string>()
      return [...named].flatMap((key) => {
        const rival = byKey.get(key)
        const short = [own, ...named].some((other) => extendsKey(other, key))
        return rival && key !== own && !short ? [rival.model] : []
      })
    },
  }
}

function build(board: Board, listed: ReadonlyArray<OpenRouterModel>) {
  const { entries: ours, logos } = board
  const match = matcherFor(board)
  const vendors = vendorTable(board)
  const known = new Set(ours.map((entry) => entry.id))
  // The matcher answers null for a name several entries share, as effort and prompt variants do.
  const taken = new Set(ours.flatMap(({ id, name }) => [id, nameId(name)]))

  /** A model's vendor by its name's family first: OpenRouter spells makers its own way. */
  const vendorOf = (row: { name: string; maker: string | null }) =>
    vendors.vendorOf({ name: row.name, maker: null }) ?? vendors.vendorOf(row)

  const listedMakes = new Map<string, Entry["makes"]>()
  const unlisted = new Map<string, Entry>()
  for (const row of listed) {
    const entry = match(row)
    const id = nameId(row.name)
    if (entry) {
      if (row.makes) listedMakes.set(entry.id, row.makes)
    } else if (id && !taken.has(id) && !unlisted.has(id)) {
      const { name, listedAt, makes } = row
      unlisted.set(id, { id, name, vendor: vendorOf(row), releaseDate: null, listedAt, makes })
    }
  }

  const scored = makesByEntry(board.variants)
  const entries = [
    ...ours.flatMap(({ id, name, vendor, releaseDate }): Array<Entry> => {
      const makes = scored.get(id)
      if (makes === undefined) return []
      return [{ id, name, vendor, releaseDate, makes: makes ?? listedMakes.get(id) ?? null }]
    }),
    ...unlisted.values(),
  ]
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  const listings = new Map(listed.map((row) => [nameId(row.name), row]))
  const logoOf = (vendor: string | null) => (vendor == null ? null : (logos[vendor] ?? null))
  const { all, rivals } = grouped(entries)

  return {
    /** Every entry a post can be filed under: the app's own, then those only OpenRouter lists. */
    entries,
    all,
    entry: (id: string) => byId.get(id) ?? null,

    /**
     * The other releases a post found for `entry` names, each a rival for the credit. A name that
     * starts the entry's, or a longer one in the text, is short for it.
     */
    rivals,

    /** Where the model a post was kept under is listed now, when that's under another id. */
    movedTo(kept: { id: string; name: string }) {
      const entry = known.has(kept.id) ? null : match(kept)
      // The matcher also pairs a dated build with the undated name, which may be another build.
      return entry && sameName(entry.name, kept.name) ? { id: entry.id, name: entry.name } : null
    },

    /** How the page shows the models with posts, those no source here lists last. */
    onPage(groups: XPostsPayload["groups"]) {
      const labels = new Map(
        groups.flatMap(({ models, label, posts }) =>
          posts.length > 0 ? models.map((id) => [id, label] as const) : [],
        ),
      )
      return [
        ...ours.flatMap(({ id, name, vendor, releaseDate, hue, shade }) =>
          labels.has(id)
            ? [
                {
                  id,
                  name,
                  vendor,
                  releaseDate,
                  hue,
                  ...(shade == null ? {} : { shade }),
                  logo: logoOf(vendor),
                  /** The id it had while only OpenRouter listed it, for links made then. */
                  formerId: nameId(name),
                },
              ]
            : [],
        ),
        ...[...labels].flatMap(([id, label]) => {
          if (known.has(id)) return []
          const row = listings.get(id)
          const vendor = vendorOf(row ?? { name: label, maker: null })
          return [
            {
              id,
              name: row?.name ?? label,
              vendor,
              releaseDate: row?.listedAt ?? null,
              ...vendors.style(vendor),
              logo: logoOf(vendor),
              formerId: id,
            },
          ]
        }),
      ]
    },
  }
}

/** Every question about which model a name, a text or a kept post means. */
export type Releases = ReturnType<typeof build>

/** The snapshot is the same object until it changes, so the releases are built once per change. */
const built = new WeakMap<
  Board["entries"],
  { listed: ReadonlyArray<OpenRouterModel>; releases: Releases }
>()

/** The releases behind the app's models and those only OpenRouter `listed` so far. */
export function releasesFrom(board: Board, listed: ReadonlyArray<OpenRouterModel>): Releases {
  const held = built.get(board.entries)
  if (held?.listed === listed) return held.releases
  const releases = build(board, listed)
  built.set(board.entries, { listed, releases })
  return releases
}
