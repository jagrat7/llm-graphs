import { matcherFor, vendorTable } from "../usage/view"
import { nameId } from "../usage/match"
import type { UsageCatalog } from "../usage/usage.types"
import type { DiscoveryModel } from "./discovery"
import type { OpenRouterModel } from "./open-router-models"
import type { XPostsPayload } from "./x-posts"

type Groups = XPostsPayload["groups"]

/** A model's vendor and colour, by its name's family first: OpenRouter spells makers its own way. */
function identify(row: { name: string; maker: string | null }, catalog: UsageCatalog) {
  const vendors = vendorTable(catalog)
  const vendor = vendors.vendorOf({ name: row.name, maker: null }) ?? vendors.vendorOf(row)
  return { vendor, ...vendors.style(vendor) }
}

/**
 * What OpenRouter adds to the app's models: the ones no source here lists yet, under the id a board
 * would give their name, and what a listed model makes when no board says.
 */
export function openRouterAdds(catalog: UsageCatalog, rows: ReadonlyArray<OpenRouterModel>) {
  const match = matcherFor(catalog)
  // The matcher answers null for a name several entries share, as effort and prompt variants do.
  const taken = new Set(catalog.entries.flatMap(({ id, name }) => [id, nameId(name)]))
  const makes = new Map<string, DiscoveryModel["makes"]>()
  const unlisted = new Map<string, DiscoveryModel>()
  for (const row of rows) {
    const entry = match(row)
    if (entry) {
      if (row.makes) makes.set(entry.id, row.makes)
      continue
    }
    const id = nameId(row.name)
    if (!id || taken.has(id) || unlisted.has(id)) continue
    const { vendor } = identify(row, catalog)
    const { name, listedAt } = row
    unlisted.set(id, { id, name, vendor, releaseDate: null, listedAt, makes: row.makes })
  }
  return { makes, unlisted: [...unlisted.values()] }
}

/** How the page shows the models with posts that no source here lists. */
export function unlistedOnPage(
  groups: Groups,
  catalog: UsageCatalog,
  rows: ReadonlyArray<OpenRouterModel>,
) {
  const known = new Set(catalog.entries.map((entry) => entry.id))
  const listed = new Map(rows.map((row) => [nameId(row.name), row]))
  const show = (id: string, label: string) => {
    const row = listed.get(id)
    const { vendor, ...style } = identify(row ?? { name: label, maker: null }, catalog)
    return {
      id,
      name: row?.name ?? label,
      vendor,
      releaseDate: row?.listedAt ?? null,
      ...style,
      logo: vendor == null ? null : (catalog.logos[vendor] ?? null),
    }
  }
  const labels = new Map(
    groups.flatMap(({ models, label }) =>
      models.filter((id) => !known.has(id)).map((id) => [id, label] as const),
    ),
  )
  return [...labels].map(([id, label]) => show(id, label))
}
