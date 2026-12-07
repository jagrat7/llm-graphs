import type { MetricSource, SourceDefinition, SourceName, SourcePayload } from "../providers"
import type { AggregatorInputs, ModelSnapshot } from "./model-aggregator.types"

import { runInBackground } from "../background"
import { sharedSourceCache, StoreUnreachableError } from "../cache/cache"
import { ProvidersService } from "../providers"
import { aggregateModels, type Derivation } from "./derive"
import { buildDiagnostics, diagnosticsLogLine, type DiagnosticsReport } from "./diagnostics"
import { catalogInput, inputsVersion, metricSourceInput } from "./inputs"

/** How long a checked snapshot is served before the next request checks the sources' stamps. */
const CHECK_INTERVAL_MS = 5_000
/** How long a version a rebuild couldn't reach is left alone, so a source that can't be read isn't asked on every check. */
const UNREACHED_VERSION_RETRY_MS = 60_000
/** A deploy's built snapshot outlives it briefly; the next deploy builds and stores its own. */
const BUILT_SNAPSHOT_TTL_SECONDS = 7 * 24 * 60 * 60

/** Listed in metadata order, the catalog last: the order `inputsVersion` joins stamps in. */
const SOURCES: ReadonlyArray<SourceDefinition<unknown>> = [
  ...Object.values(ProvidersService.metricSources),
  ProvidersService.catalog,
]

type Aggregation = {
  /** The sources' stamps, which move only when their content does: all that can change the result within a deploy. */
  version: string
  snapshot: ModelSnapshot
  /** Absent for a snapshot another instance built; diagnostics rebuild it from the payloads. */
  derivation: Derivation | null
  report: DiagnosticsReport | null
}

type FullAggregation = Aggregation & { derivation: Derivation }

function hasDerivation(aggregation: Aggregation): aggregation is FullAggregation {
  return aggregation.derivation != null
}

type BuiltSnapshot = { version: string; snapshot: ModelSnapshot }

function isBuiltSnapshot(value: unknown): value is BuiltSnapshot {
  return (
    value != null &&
    typeof value === "object" &&
    "version" in value &&
    typeof value.version === "string" &&
    "snapshot" in value &&
    value.snapshot != null
  )
}

async function gzipJson(value: unknown) {
  const zipped = new Blob([JSON.stringify(value)])
    .stream()
    .pipeThrough(new CompressionStream("gzip"))
  return Buffer.from(await new Response(zipped).arrayBuffer()).toString("base64")
}

async function gunzipJson(base64: string): Promise<unknown> {
  const unzipped = new Blob([Buffer.from(base64, "base64")])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"))
  return JSON.parse(await new Response(unzipped).text())
}

/**
 * Serves the snapshot from memory, checks the sources' stamps at most every few seconds with
 * one small read, and rebuilds only when a stamp moved, which happens only when a source's
 * content changed. An instance whose snapshot is out of date first asks whether another instance
 * of the same deploy already built that version, and downloads it only then. Once a stamp moves,
 * the snapshot on hand keeps being served while the rebuild runs after the response; only an
 * instance with nothing to serve builds on the request. With the store unreachable it keeps
 * serving what it has.
 */
export class ModelAggregatorService {
  /** Every source the snapshot is built from, by name. */
  static readonly sourceNames: ReadonlyArray<SourceName> = [
    ...ProvidersService.names,
    ProvidersService.catalog.name,
  ]

  private latest: Aggregation | null = null
  private checkedAt = Number.NEGATIVE_INFINITY
  /** One check at a time, however many requests arrive while it runs. */
  private checking: Promise<Aggregation> | undefined
  /** One build at a time, whether a request waits on it or it runs after the response. */
  private building: Promise<FullAggregation> | undefined
  /** One catch-up at a time; a failure keeps the snapshot on hand, and the next check retries. */
  private catchingUp: Promise<void> | undefined
  private sharedTag: string | undefined
  private unreached: { version: string | null; retryAt: number } | undefined

  constructor(
    private readonly cache = sharedSourceCache(),
    /** Names the code that built a snapshot, so no build reuses or tags one an older build made. */
    private readonly buildId: string = import.meta.env.BUILD_ID,
    private readonly now: () => number = Date.now,
    /** Off in dev, so each restart doesn't leave its own copy in Redis for a week. */
    private readonly shareBuilt: boolean = !import.meta.env.DEV,
    private readonly background: (task: Promise<unknown>) => void = runInBackground,
  ) {}

  async getSnapshot(): Promise<ModelSnapshot> {
    return (await this.current()).snapshot
  }

  /** The snapshot and a tag naming it, which changes only when a source's content changes or code deploys. */
  async getTaggedSnapshot(): Promise<{ tag: string; snapshot: ModelSnapshot }> {
    const { version, snapshot } = await this.current()

    return { tag: await this.tagOf(version), snapshot }
  }

  private async tagOf(version: string) {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`${this.buildId}|${version}`),
    )

    return Array.from(new Uint8Array(digest).subarray(0, 16), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("")
  }

  /**
   * Fetches the named sources now instead of when their copies go stale, then rebuilds from them.
   * A source whose fetch fails keeps its last good copy and has no `fetchedAt`.
   */
  async refreshSources(names: ReadonlyArray<SourceName>) {
    const before = new Set((await this.getSnapshot()).entries.map((entry) => entry.id))
    const wanted = new Set<string>(names)
    const refreshed = await Promise.all(
      SOURCES.filter((source) => wanted.has(source.name)).map(async (source) => ({
        source: source.name,
        fetchedAt: (await this.cache.refreshNow(source))?.fetchedAt ?? null,
      })),
    )
    // A build that started before the refreshes read the old copies, so this one waits it out.
    await this.building?.catch(() => undefined)
    const { snapshot } = await this.rebuild()

    return {
      refreshed,
      added: snapshot.entries
        .filter((entry) => !before.has(entry.id))
        .map(({ id, name }) => ({ id, name })),
    }
  }

  /** The same result production serves, so it shows what today's rules do with new models. */
  async getDiagnostics() {
    const current = await this.current()

    return this.reportFor(hasDerivation(current) ? current : await this.rebuild())
  }

  private current() {
    if (this.latest && this.now() - this.checkedAt < CHECK_INTERVAL_MS) {
      return Promise.resolve(this.latest)
    }

    this.checking ??= this.check().finally(() => {
      this.checking = undefined
    })

    return this.checking
  }

  private async check() {
    let stamps: Record<string, string | null>
    try {
      stamps = await this.cache.stamps(SOURCES)
    } catch (error) {
      if (!(error instanceof StoreUnreachableError)) throw error
      this.checkedAt = this.now()
      return this.latest ?? this.rebuild()
    }
    this.checkedAt = this.now()
    for (const source of SOURCES) this.cache.refreshIfStale(source)

    // A source with no stamp has a copy stored before stamps existed, or none: only reading them
    // all tells what the snapshot should be.
    const version = SOURCES.some((source) => stamps[source.cacheKey] == null)
      ? null
      : SOURCES.map((source) => stamps[source.cacheKey]).join("|")
    if (version != null && this.latest?.version === version) return this.latest

    if (!this.latest) {
      const built = await this.readBuilt(version)
      if (!built) return this.rebuild()
      this.latest = { ...built, derivation: null, report: null }
      return this.latest
    }

    if (this.unreached?.version === version && this.now() < this.unreached.retryAt) {
      return this.latest
    }
    this.catchingUp ??= this.catchUp(version).finally(() => {
      this.catchingUp = undefined
    })
    this.background(this.catchingUp)

    return this.latest
  }

  /**
   * Brings an outdated snapshot up to `version` after the response: from the copy another
   * instance of this deploy saved when it built that version, by building otherwise.
   */
  private async catchUp(version: string | null) {
    try {
      const built = await this.readBuilt(version)
      if (built) this.latest = { ...built, derivation: null, report: null }
      else await this.rebuild()
    } catch (error) {
      console.error("[aggregator] background update failed:", error)
    }
    this.unreached =
      this.latest?.version === version
        ? undefined
        : { version, retryAt: this.now() + UNREACHED_VERSION_RETRY_MS }
  }

  /** Builds the snapshot, joining a build already running. */
  private rebuild(): Promise<FullAggregation> {
    this.building ??= this.build().finally(() => {
      this.building = undefined
    })

    return this.building
  }

  /** Reads every source's payload and builds the snapshot, as each request used to. */
  private async build(): Promise<FullAggregation> {
    const startedAt = performance.now()
    // Listed in metadata order: the first source listing a model names it.
    const inputs: AggregatorInputs = {
      metricSources: await Promise.all(
        Object.values(ProvidersService.metricSources).map((source) =>
          this.readMetricSource(source),
        ),
      ),
      catalog: catalogInput(await this.cache.read(ProvidersService.catalog)),
    }
    const derivation = aggregateModels(inputs)
    const rebuilt: FullAggregation = {
      version: inputsVersion(inputs),
      snapshot: derivation.snapshot,
      derivation,
      report: null,
    }
    this.latest = rebuilt
    this.checkedAt = this.now()

    // Saved after the response, which needs only the snapshot in memory.
    this.background(
      this.writeBuilt(rebuilt).catch((error: unknown) => {
        if (!(error instanceof StoreUnreachableError)) throw error
        console.warn("[aggregator] the built snapshot wasn't shared:", error)
      }),
    )
    // The diagnostics report costs many times the build, so only its endpoint builds it.
    console.info(
      `[aggregator] built ${rebuilt.snapshot.entries.length} entries in ${Math.round(performance.now() - startedAt)} ms`,
    )

    return rebuilt
  }

  private builtKey() {
    return this.shareBuilt ? `llm-scores:snapshot:${this.buildId}` : null
  }

  /**
   * The shared snapshot, when it is the build of `version`. Its version is a small key of its
   * own, so the snapshot is downloaded only when it is the one wanted.
   */
  private async readBuilt(version: string | null): Promise<BuiltSnapshot | null> {
    const key = this.builtKey()
    if (!key || version == null) return null

    try {
      const tag = await this.tagOf(version)
      if ((await this.cache.readShared(versionKey(key))) !== storedTag(tag)) return null

      const stored = await this.cache.readShared(key)
      const built = typeof stored === "string" ? await gunzipJson(stored) : null
      if (!isBuiltSnapshot(built) || built.version !== version) return null

      this.sharedTag = tag
      return built
    } catch (error) {
      console.warn("[aggregator] the shared snapshot couldn't be read:", error)
      return null
    }
  }

  /**
   * Only a complete build is shared; one missing a source would hide it until the next build.
   * A version already shared isn't written again.
   */
  private async writeBuilt({ version, snapshot }: Aggregation) {
    const key = this.builtKey()
    if (!key || version.split("|").includes("none")) return

    const tag = await this.tagOf(version)
    if (this.sharedTag === tag) return
    if ((await this.cache.readShared(versionKey(key))) === storedTag(tag)) {
      this.sharedTag = tag
      return
    }

    const built: BuiltSnapshot = { version, snapshot }
    const startedAt = performance.now()
    await this.cache.writeShared(key, await gzipJson(built), BUILT_SNAPSHOT_TTL_SECONDS)
    await this.cache.writeShared(versionKey(key), storedTag(tag), BUILT_SNAPSHOT_TTL_SECONDS)
    this.sharedTag = tag
    // Logged under the request that built it only while the platform keeps the instance alive
    // past the response, so it shows whether the after-response save finishes.
    console.info(
      `[aggregator] saved the built snapshot in ${Math.round(performance.now() - startedAt)} ms`,
    )
  }

  private async readMetricSource(source: MetricSource<SourcePayload<unknown>, unknown>) {
    return metricSourceInput(source, await this.cache.read(source))
  }

  /** Builds the report once per aggregation and writes its one log line. */
  private reportFor(aggregation: FullAggregation) {
    if (!aggregation.report) {
      aggregation.report = buildDiagnostics(aggregation.derivation)
      console.info(diagnosticsLogLine(aggregation.report, aggregation.snapshot.entries.length))
    }

    return aggregation.report
  }
}

function versionKey(builtKey: string) {
  return `${builtKey}:version`
}

/** Prefixed so the store's client never reads an all-digit tag back as a number. */
function storedTag(tag: string) {
  return `sha256:${tag}`
}

export type { ModelEntry, ModelSnapshot, ModelVariant } from "./model-aggregator.types"
export type { MetricKey, ReasoningMode, SourceName } from "../providers"
