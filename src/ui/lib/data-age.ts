import type { ModelSnapshot, ProviderName, ProvidersInfo } from "#/server/api"

/** The compact step the footer and its popover share: "now", "14m", "9h", "2d". */
export function shortAge(ms: number) {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return "now"
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

/** The span from the freshest source to the stalest, as one label. */
export function ageRange(newestMs: number, oldestMs: number) {
  const newest = shortAge(newestMs)
  const oldest = shortAge(oldestMs)
  if (newest === oldest) return newest === "now" ? "just now" : `${newest} ago`
  return `${newest} – ${oldest} ago`
}

/** A source's name, and the provider whose logo marks it; the models.dev catalog has none of its own. */
export type SourceAge = { key: string; name: string; logo: ProviderName; ageMs: number | null }

function isProvider(key: string, names: ProvidersInfo["displayNames"]): key is ProviderName {
  return Object.hasOwn(names, key)
}

/** Each source's age, freshest first; a source with no data this run sorts last. */
export function sourceAges(
  fetchedAt: ModelSnapshot["fetchedAt"],
  displayNames: ProvidersInfo["displayNames"],
  now: number,
): Array<SourceAge> {
  return Object.entries(fetchedAt)
    .map(([key, stamp]) => {
      const provider = isProvider(key, displayNames)
      return {
        key,
        name: provider ? displayNames[key] : "models.dev catalog",
        logo: provider ? key : "modelsDevListing",
        ageMs: stamp ? Math.max(0, now - Date.parse(stamp)) : null,
      }
    })
    .toSorted((a, b) => (a.ageMs ?? Infinity) - (b.ageMs ?? Infinity))
}
