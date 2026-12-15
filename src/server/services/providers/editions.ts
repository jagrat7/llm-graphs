import { BENCHMARK_MIN_COVERAGE, BENCHMARK_MIN_MODELS } from "#/packages/contracts"
import { hasResult } from "./benchmark-activity"
import type {
  Edition,
  EditionState,
  MetricRow,
  ProviderName,
  SourcePayload,
} from "./provider.types"
import type { MetricProvider } from "./metric-provider"

/** The original unversioned id was already shared in links before edition discovery. */
export function editionId(family: ProviderName, original: string, version: string): ProviderName {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- runtime ids are registered in the snapshot and provider metadata together
  return version === original ? family : (`${family}@${version}` as ProviderName)
}

export function editionRows(rows: Array<MetricRow>, displayName: string, state?: EditionState) {
  if (!state || state.original === state.current.version) return rows
  const label = (text: string) =>
    text.replace(displayName, displayName.replace(state.original, state.current.version))
  for (const row of rows) {
    if (row.configuration) row.configuration = label(row.configuration)
    if (row.harness) row.harness = label(row.harness)
    for (const measurement of Object.values(row.measurements ?? {})) {
      measurement.label = label(measurement.label)
      if (measurement.detail) measurement.detail = label(measurement.detail)
    }
  }
  return rows
}

function scored(rows: Array<MetricRow>) {
  return new Set(rows.filter((row) => hasResult(row.metrics)).map((row) => row.sourceModelId))
}

/**
 * Discovery must never stop the served edition from refreshing. When the successor can't be read
 * or accepted, refresh the served edition alone and keep the edition state as it was.
 */
export async function refreshServed<T>(
  provider: MetricProvider<T>,
  previous: SourcePayload<T> | undefined,
  discover: () => Promise<SourcePayload<T>>,
  served: () => Promise<SourcePayload<T> | null | undefined>,
): Promise<SourcePayload<T>> {
  try {
    return await discover()
  } catch (error) {
    const payload = await served().catch(() => null)
    if (!payload) throw error
    provider.validatePayload(payload)
    return previous?.editions ? { ...payload, editions: previous.editions } : payload
  }
}

/** An edition is a new series. Never infer a migration from a changed timestamp or effort. */
export function selectEdition<T>(
  provider: MetricProvider<T>,
  initial: Edition,
  previous: SourcePayload<T> | undefined,
  published: Edition,
  latest: SourcePayload<T>,
  incumbent?: SourcePayload<T>,
): SourcePayload<T> {
  provider.validatePayload(latest)
  const state = previous?.editions ?? { original: initial.version, current: initial, archives: [] }
  const current = state.current
  const order = published.version.localeCompare(current.version, "en", { numeric: true })
  if (order < 0 || (!order && published.dataset !== current.dataset))
    throw new Error("Publisher returned an older edition or changed its dataset")
  if (!order)
    return state.archives.length
      ? { ...latest, editions: { ...state, candidate: undefined } }
      : latest
  const active = incumbent ?? previous
  if (!active) throw new Error("Missing baseline for a new edition")
  provider.validatePayload(active)
  const rows = editionRows(provider.toMetricRows(active), provider.displayName, state)
  const old = scored(rows)
  const next = scored(provider.toMetricRows(latest))
  const models = [...next].toSorted()
  const candidate = state.candidate
  const same = candidate?.version === published.version && candidate.dataset === published.dataset
  const compatible =
    published.version.split(".")[0] === initial.version.split(".")[0] &&
    !latest.dropped.length &&
    !(candidate?.version === published.version && (!same || candidate.reason === "adapter"))
  const enough = next.size >= Math.max(BENCHMARK_MIN_MODELS, old.size * BENCHMARK_MIN_COVERAGE)
  const growing = same && models.some((id) => !old.has(id) && !candidate.models?.includes(id))
  if (compatible && enough && growing) {
    return {
      ...latest,
      editions: {
        original: state.original,
        current: published,
        archives: [...state.archives, { version: current.version, rows }],
      },
    }
  }
  return {
    ...active,
    editions: {
      ...state,
      candidate: {
        ...published,
        models,
        reason: compatible ? "watch" : "adapter",
      },
    },
  }
}
