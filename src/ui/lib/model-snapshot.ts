import type { QueryClient, UseQueryResult } from "@tanstack/react-query"

import { queryOptions, useQueries, useQuery, useQueryClient } from "@tanstack/react-query"
import { createIsomorphicFn } from "@tanstack/react-start"
import { useEffect, useRef, useState } from "react"

import type { ModelSnapshot, ProviderName, SnapshotIndex } from "#/server/api"

import { api } from "#/server/api"
import {
  BACKGROUND_PARTS_TIMEOUT_MS,
  SNAPSHOT_INDEX_PATH,
  snapshotPartPath,
} from "#/packages/contracts"

/**
 * The browser fetches the snapshot in parts: a small index naming each part by a hash of its
 * content, then the models, the logos and the sources the chart on screen draws, then the rest
 * once it is idle. A part's address never serves anything else, so the browser and the CDN keep
 * it for good, and a refresh of one source costs a visit only that source's part and the index.
 */

/** Each part's hash and the sources' ages: read directly on the server, as plain JSON in the browser. */
const fetchSnapshotIndex = createIsomorphicFn()
  .server(() => api.models.snapshotIndex())
  .client(async (): Promise<SnapshotIndex> => {
    const response = await fetch(SNAPSHOT_INDEX_PATH)
    if (!response.ok) throw new Error(`Snapshot index request failed: ${response.status}`)

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- our own route serializes this type
    return (await response.json()) as SnapshotIndex
  })

/** Never stale, so the data on screen only changes on reload. */
export const snapshotIndexQuery = queryOptions({
  queryKey: ["models", "snapshot-index"],
  queryFn: () => fetchSnapshotIndex(),
  staleTime: Infinity,
  gcTime: Infinity,
})

/** The server no longer has a part the index named, so the index is out of date. */
class PartGoneError extends Error {}

function snapshotPartQuery(hash: string) {
  return queryOptions({
    queryKey: ["models", "snapshot-part", hash],
    queryFn: async (): Promise<unknown> => {
      const response = await fetch(snapshotPartPath(hash))
      if (response.status === 404) throw new PartGoneError(`Snapshot part ${hash} is gone`)
      if (!response.ok) throw new Error(`Snapshot part request failed: ${response.status}`)

      return response.json()
    },
    staleTime: Infinity,
    gcTime: Infinity,
    retry: (failures, error) => !(error instanceof PartGoneError) && failures < 3,
  })
}

/** Every part, once each: two sources with no rows share one. */
function allParts(index: SnapshotIndex) {
  return [...new Set([index.entries, index.logos, ...Object.values(index.variants)])]
}

/** The parts drawing `sources` takes: the models, the logos and those sources' rows. */
function partsFor(index: SnapshotIndex, sources: ReadonlyArray<ProviderName>) {
  return [
    ...new Set([index.entries, index.logos, ...sources.map((source) => index.variants[source])]),
  ]
}

/** Starts fetching what drawing `sources` takes, as a link's loader does before it opens. */
export async function prefetchSnapshot(
  queryClient: QueryClient,
  sources: ReadonlyArray<ProviderName>,
) {
  const index = await queryClient.ensureQueryData(snapshotIndexQuery)
  await Promise.all(
    partsFor(index, sources).map((hash) => queryClient.prefetchQuery(snapshotPartQuery(hash))),
  )
}

/**
 * Every source's rows, fetched now where they aren't in yet, for a choice that must check them
 * all before the background parts arrive.
 */
export async function fetchWholeSnapshot(queryClient: QueryClient) {
  const index = await queryClient.ensureQueryData(snapshotIndexQuery)
  const hashes = allParts(index)
  const bodies = await Promise.all(
    hashes.map((hash) => queryClient.ensureQueryData(snapshotPartQuery(hash))),
  )

  return assembleSnapshot(index, new Map(hashes.map((hash, at) => [hash, bodies[at]])))
}

/**
 * The snapshot from `parts`, by hash, or undefined until the models and logos are among them.
 * A source whose part is missing has no rows.
 */
export function assembleSnapshot(
  index: SnapshotIndex,
  parts: ReadonlyMap<string, unknown>,
): ModelSnapshot | undefined {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- parts our own route serializes
  const entries = parts.get(index.entries) as ModelSnapshot["entries"] | undefined
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- parts our own route serializes
  const logos = parts.get(index.logos) as ModelSnapshot["logos"] | undefined
  if (entries == null || logos == null) return undefined

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the index's own keys, and parts our own route serializes
  const variants = Object.fromEntries(
    Object.entries(index.variants).map(([source, hash]) => [source, parts.get(hash) ?? []]),
  ) as ModelSnapshot["variants"]

  return {
    entries,
    logos,
    variants,
    fetchedAt: index.fetchedAt,
    ...(index.editions && { editions: index.editions }),
  }
}

type PartsState = {
  snapshot: ModelSnapshot | undefined
  complete: ModelSnapshot | undefined
  /** A part the chart needs failed for a reason other than the server no longer having it. */
  failed: boolean
  /** The parts the server said it no longer has, so a change means the index is out of date. */
  gone: string
  /** Whether the chart needs one of those parts. */
  goneWanted: boolean
}

/**
 * Puts together what the parts fetched so far allow. React Query keeps the previous result
 * wherever this one is equal, so a part arriving for another source leaves `snapshot` as it was.
 */
function combineParts(
  results: Array<UseQueryResult>,
  index: SnapshotIndex | undefined,
  hashes: ReadonlyArray<string>,
  wanted: ReadonlyArray<string>,
): PartsState {
  const fetched = new Map(
    hashes.flatMap((hash, at) =>
      results[at]?.data === undefined ? [] : [[hash, results[at].data]],
    ),
  )
  const wantedIn = wanted.every((hash) => fetched.has(hash))

  return {
    snapshot:
      index && wantedIn
        ? assembleSnapshot(index, new Map(wanted.map((hash) => [hash, fetched.get(hash)])))
        : undefined,
    complete:
      index && fetched.size === hashes.length ? assembleSnapshot(index, fetched) : undefined,
    failed: hashes.some(
      (hash, at) =>
        wanted.includes(hash) &&
        results[at]?.isError &&
        !(results[at].error instanceof PartGoneError),
    ),
    goneWanted: hashes.some(
      (hash, at) => wanted.includes(hash) && results[at]?.error instanceof PartGoneError,
    ),
    gone: results
      .flatMap((result) => (result.error instanceof PartGoneError ? [result.error.message] : []))
      .join(","),
  }
}

function whenIdle(run: () => void) {
  if (typeof requestIdleCallback === "function") {
    const handle = requestIdleCallback(run, { timeout: BACKGROUND_PARTS_TIMEOUT_MS })
    return () => cancelIdleCallback(handle)
  }
  const handle = setTimeout(run, 200)
  return () => clearTimeout(handle)
}

export type ModelSnapshotState = {
  /**
   * The models, the logos and the sources asked for, once all of them are in; other sources
   * have no rows. It changes only when those parts do, not as the rest arrive.
   */
  snapshot: ModelSnapshot | undefined
  /** Every source, once all are in, so a check across all of them can trust what it finds. */
  complete: ModelSnapshot | undefined
  isError: boolean
}

/**
 * The snapshot, fetched part by part: first the models, the logos and `sources`, then, with
 * `rest`, every other source once the browser is idle, so the next tab rarely waits.
 */
export function useModelSnapshot({
  sources,
  enabled = true,
  rest = false,
  seed,
}: {
  sources: ReadonlyArray<ProviderName>
  enabled?: boolean
  rest?: boolean
  /** An index the server sent with the page, which saves the browser asking for it. */
  seed?: SnapshotIndex | null
}): ModelSnapshotState {
  const queryClient = useQueryClient()
  useEffect(() => {
    if (seed && queryClient.getQueryData(snapshotIndexQuery.queryKey) == null) {
      queryClient.setQueryData(snapshotIndexQuery.queryKey, seed)
    }
  }, [queryClient, seed])

  const { data: index, isError: indexFailed } = useQuery({ ...snapshotIndexQuery, enabled })
  const [idle, setIdle] = useState(false)
  const hashes = index ? allParts(index) : []
  const wanted = index ? partsFor(index, sources) : []
  const parts = useQueries({
    queries: hashes.map((hash) => ({
      ...snapshotPartQuery(hash),
      enabled: enabled && (idle || wanted.includes(hash)),
    })),
    combine: (results) => combineParts(results, index, hashes, wanted),
  })

  const ready = parts.snapshot != null
  useEffect(() => {
    if (!rest || !ready || idle) return undefined
    return whenIdle(() => setIdle(true))
  }, [rest, ready, idle])

  // A part the server no longer has means a newer version replaced the index: read it again,
  // then ask once more for any part it still names, which another server may have had a moment
  // ago, as during a deploy. Once for each set of missing parts: the retry clears their errors
  // while it runs, so the set it retried is kept in a ref that outlives the effect. Only a part
  // still missing after that counts as an error, so the chart waits rather than flashing one.
  const retried = useRef("")
  const [settled, setSettled] = useState("")
  useEffect(() => {
    if (!parts.gone || parts.gone === retried.current) return
    const gone = parts.gone
    retried.current = gone
    void queryClient
      .refetchQueries({ queryKey: snapshotIndexQuery.queryKey })
      .then(() =>
        queryClient.refetchQueries({
          queryKey: ["models", "snapshot-part"],
          predicate: (query) => query.state.status === "error",
        }),
      )
      .finally(() => setSettled(gone))
  }, [queryClient, parts.gone])

  return {
    snapshot: parts.snapshot,
    complete: parts.complete,
    isError: indexFailed || parts.failed || (parts.goneWanted && settled === parts.gone),
  }
}
