import { SOURCE_STAMPS_KEY } from "#/packages/contracts"

import { SourceCache } from "../cache/cache"
import { CountingStore } from "../cache/counting-store"
import { ProvidersService, type SourceDefinition } from "../providers"
import { fixtures } from "./fixture-inputs"
import { ModelAggregatorService } from "."

const active = Object.values(ProvidersService.metricSources).filter((source) =>
  ModelAggregatorService.sourceNames.includes(source.name),
)

/** Every live source's committed fixture, under the key the cache stores it at. */
export const payloads = [
  ...active.map((source) => ({
    key: source.cacheKey,
    value: fixtures[source.name],
  })),
  { key: ProvidersService.catalog.cacheKey, value: fixtures.modelsDev },
]

export const sources: ReadonlyArray<SourceDefinition<unknown>> = [
  ...active,
  ProvidersService.catalog,
]

export const fixturePayloads = new Map<string, unknown>(
  payloads.map(({ key, value }) => [key, value.payload]),
)

/** The earliest fixture's fetch time, so no fixture is stale and nothing reaches the network. */
export const start = Math.min(...payloads.map(({ value }) => Date.parse(value.fetchedAt)))

/** An in-memory store holding every fixture, stamped as a refresh stores it. */
export async function seededStore(clock: { now: number }) {
  const store = new CountingStore(() => clock.now)
  for (const { key, value } of payloads) {
    await store.setWithHashField(key, value, SOURCE_STAMPS_KEY, key, value.fetchedAt)
  }
  store.reset()
  return store
}

/** Work the services handed off to run after the response. */
const background: Array<Promise<unknown>> = []

/** Waits for every hand-off, including any a finished one started, and for refreshes under way. */
export async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 0))
  while (background.length > 0) {
    await Promise.all(background.splice(0))
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

/** The snapshot service as the app builds it, over `store`, on a test clock. */
export function service(store: CountingStore, clock: { now: number }, buildId = "build-1") {
  const now = () => clock.now
  return new ModelAggregatorService(new SourceCache(store, now), buildId, now, true, (task) => {
    background.push(task)
  })
}
