import type { ProviderName, SourceName } from "../providers"
import type { ModelSnapshot } from "./model-aggregator.types"

import { PART_HASH_BYTES } from "#/packages/contracts"

/**
 * What a page needs to fetch the snapshot piece by piece: each part's hash, which names its
 * content, and the sources' ages, which are too small to be a part of their own.
 */
export type SnapshotIndex = {
  editions?: ModelSnapshot["editions"]
  entries: string
  logos: string
  variants: Record<ProviderName, string>
  fetchedAt: Record<SourceName, string | null>
}

/** The snapshot split into its index and each part's JSON, by hash. */
export type SnapshotParts = {
  index: SnapshotIndex
  bodies: ReadonlyMap<string, string>
}

async function hashOf(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))

  return Array.from(new Uint8Array(digest).subarray(0, PART_HASH_BYTES), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("")
}

/**
 * One part for the models, one for the logos and one per source's variants. A part's hash
 * changes only when its content does, so a refresh of one source leaves every other part's
 * hash, and every copy a browser or the CDN holds of it, as it was.
 */
export async function splitSnapshot(snapshot: ModelSnapshot): Promise<SnapshotParts> {
  const bodies = new Map<string, string>()
  async function part(value: unknown) {
    const body = JSON.stringify(value)
    const hash = await hashOf(body)
    bodies.set(hash, body)
    return hash
  }

  const [entries, logos, variants] = await Promise.all([
    part(snapshot.entries),
    part(snapshot.logos),
    Promise.all(
      Object.entries(snapshot.variants).map(async ([source, rows]) => [source, await part(rows)]),
    ),
  ])

  return {
    index: {
      ...(snapshot.editions && { editions: snapshot.editions }),
      entries,
      logos,
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the snapshot's own keys
      variants: Object.fromEntries(variants) as SnapshotIndex["variants"],
      fetchedAt: snapshot.fetchedAt,
    },
    bodies,
  }
}

/** Every hash the index names, once each: two sources with no rows share one part. */
export function partHashes(index: SnapshotIndex) {
  return [...new Set([index.entries, index.logos, ...Object.values(index.variants)])]
}

/** Puts the snapshot back together from its parts, or null when one is missing. */
export function joinSnapshot(
  index: SnapshotIndex,
  bodies: ReadonlyMap<string, string>,
): ModelSnapshot | null {
  if (partHashes(index).some((hash) => !bodies.has(hash))) return null
  const read = (hash: string): unknown => JSON.parse(bodies.get(hash) ?? "null")

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- parts this module wrote
  return {
    ...(index.editions && { editions: index.editions }),
    entries: read(index.entries),
    logos: read(index.logos),
    variants: Object.fromEntries(
      Object.entries(index.variants).map(([source, hash]) => [source, read(hash)]),
    ),
    fetchedAt: index.fetchedAt,
  } as ModelSnapshot
}

export function isSnapshotIndex(value: unknown): value is SnapshotIndex {
  return (
    value != null &&
    typeof value === "object" &&
    "entries" in value &&
    typeof value.entries === "string" &&
    "logos" in value &&
    typeof value.logos === "string" &&
    "variants" in value &&
    value.variants != null &&
    typeof value.variants === "object" &&
    Object.values(value.variants).every((hash) => typeof hash === "string") &&
    "fetchedAt" in value &&
    value.fetchedAt != null &&
    typeof value.fetchedAt === "object"
  )
}
