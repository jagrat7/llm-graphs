import type { MetricSource, SourceDefinition, SourceName, SourcePayload } from "../providers"
import type { AggregatorInputs, ModelSnapshot } from "./model-aggregator.types"

import {
  SERVED_VERSIONS,
  SNAPSHOT_INDEX_FIELD,
  SNAPSHOT_PARTS_TTL_SECONDS,
  STAMPS_CHECK_INTERVAL_MS,
  UNREACHED_VERSION_RETRY_MS,
  snapshotPartsKey,
} from "#/packages/contracts"

import { runInBackground } from "../background"
import { sharedSourceCache, StoreUnreachableError } from "../cache/cache"
import { baseline } from "../providers/benchmark-activity"
import { retiredBoards, retiredBenchmarks } from "../providers/retired"
import { ProvidersService } from "../providers"
import { benchmarkReport } from "./benchmarks"
import { aggregateModels, type Derivation } from "./derive"
import { buildDiagnostics, diagnosticsLogLine, type DiagnosticsReport } from "./diagnostics"
import { catalogInput, inputsVersion, metricSourceInput } from "./inputs"
import {
  joinSnapshot,
  isSnapshotIndex,
  partHashes,
  splitSnapshot,
  type SnapshotIndex,
  type SnapshotParts,
} from "./snapshot-parts"

/** Listed in metadata order, the catalog last: the order `inputsVersion` joins stamps in. */
const SOURCES: ReadonlyArray<SourceDefinition<unknown>> = [
  ...Object.values(ProvidersService.metricSources).filter(
    (source) => !retiredBenchmarks.includes(source.name),
  ),
  ProvidersService.catalog,
]

type Aggregation = {
  /** The sources' stamps, which move only when their content does: all that can change the result within a deploy. */
  version: string
  snapshot: ModelSnapshot
  /** Absent for a snapshot another instance built; diagnostics rebuild it from the payloads. */
  derivation: Derivation | null
  report: DiagnosticsReport | null
  /** Made on first use: the index and the parts pages fetch, and what instances share. */
  parts?: Promise<SnapshotParts>
}

type FullAggregation = Aggregation & { derivation: Derivation }

function hasDerivation(aggregation: Aggregation): aggregation is FullAggregation {
  return aggregation.derivation != null
}

type SharedIndex = { version: string; index: SnapshotIndex }

function isSharedIndex(value: unknown): value is SharedIndex {
  return (
    value != null &&
    typeof value === "object" &&
    "version" in value &&
    typeof value.version === "string" &&
    "index" in value &&
    isSnapshotIndex(value.index)
  )
}

async function gzip(text: string) {
  const zipped = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))
  return Buffer.from(await new Response(zipped).arrayBuffer()).toString("base64")
}

async function gunzip(base64: string) {
  const unzipped = new Blob([Buffer.from(base64, "base64")])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"))
  return new Response(unzipped).text()
}

/**
 * Serves the snapshot from memory, checks the sources' stamps at most every few seconds with
 * one small read, and rebuilds only when a stamp moved, which happens only when a source's
 * content changed. An instance whose snapshot is out of date first asks whether another instance
 * of the same deploy already built that version, and downloads its parts only then. Instances
 * share the snapshot as parts named by their content, so a new version uploads only the parts
 * that changed. Once a stamp moves,
 * the snapshot on hand keeps being served while the rebuild runs after the response; only an
 * instance with nothing to serve builds on the request. With the store unreachable it keeps
 * serving what it has.
 */
export class ModelAggregatorService {
  /** Every source the snapshot is built from, by name. */
  static readonly sourceNames: ReadonlyArray<SourceName> = [
    ...ProvidersService.names.filter((name) => !retiredBenchmarks.includes(name)),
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
  /** The version this instance knows the shared parts make up, so it doesn't upload it again. */
  private sharedVersion: string | undefined
  /** The latest aggregation first, then the ones it replaced, whose parts are still served. */
  private served: Array<Aggregation> = []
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

  /** The index of the snapshot `getTaggedSnapshot` answers, under the same tag. */
  async getSnapshotIndex(): Promise<{ tag: string; index: SnapshotIndex }> {
    const current = await this.current()
    const [tag, { index }] = await Promise.all([this.tagOf(current.version), this.partsOf(current)])

    return { tag, index }
  }

  /** A part's JSON, while it belongs to one of the last few versions; null otherwise. */
  async getSnapshotPart(hash: string): Promise<string | null> {
    await this.current()
    for (const aggregation of this.served) {
      const body = (await this.partsOf(aggregation)).bodies.get(hash)
      if (body != null) return body
    }

    return null
  }

  private partsOf(aggregation: Aggregation) {
    aggregation.parts ??= splitSnapshot(aggregation.snapshot)
    return aggregation.parts
  }

  private serve<T extends Aggregation>(aggregation: T) {
    this.latest = aggregation
    this.served = [
      aggregation,
      ...this.served.filter((each) => each.version !== aggregation.version),
    ].slice(0, SERVED_VERSIONS)

    return aggregation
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

  /** Only the public measurements needed to keep an old graph working after a removal. */
  async getBenchmarkArchive(name: string) {
    const source = Object.values(ProvidersService.metricSources).find((item) => item.name === name)
    if (!source || (!source.metrics.score && !source.metrics.conversationalDynamics)) return null
    const input =
      retiredBoards.find((board) => board.name === name) ?? (await this.readMetricSource(source))
    if (!input.rows.length) return null
    return {
      ...input,
      activity: input.activity ?? (input.version ? baseline(input.version) : undefined),
      dropped: [],
      editions: input.editions && { ...input.editions, candidate: undefined },
    }
  }

  /** Re-read check times even when the snapshot's content and ETag haven't changed. */
  async getBenchmarkActivity() {
    const inputs = await this.readInputs()
    const snapshot =
      this.latest?.version === inputsVersion(inputs)
        ? this.latest.snapshot
        : aggregateModels(inputs).snapshot
    return benchmarkReport(inputs, snapshot, this.now())
  }

  private async readInputs(): Promise<AggregatorInputs> {
    // Listed in metadata order: the first source listing a model names it.
    return {
      metricSources: await Promise.all(
        Object.values(ProvidersService.metricSources).map(
          async (source) =>
            retiredBoards.find((board) => board.name === source.name) ??
            this.readMetricSource(source),
        ),
      ),
      catalog: catalogInput(await this.cache.read(ProvidersService.catalog)),
    }
  }

  private current() {
    if (this.latest && this.now() - this.checkedAt < STAMPS_CHECK_INTERVAL_MS) {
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
      return built ? this.serve(built) : this.rebuild()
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
      if (built) this.serve(built)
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
    const inputs = await this.readInputs()
    const derivation = aggregateModels(inputs)
    const rebuilt: FullAggregation = {
      version: inputsVersion(inputs),
      snapshot: derivation.snapshot,
      derivation,
      report: null,
    }
    this.serve(rebuilt)
    this.checkedAt = this.now()

    // Saved after the response, which needs only the snapshot in memory.
    this.background(
      this.writeBuilt(rebuilt).catch((error: unknown) => {
        if (!(error instanceof StoreUnreachableError)) throw error
        console.warn("[aggregator] the snapshot's parts weren't shared:", error)
      }),
    )
    // The diagnostics report costs many times the build, so only its endpoint builds it.
    console.info(
      `[aggregator] built ${rebuilt.snapshot.entries.length} entries in ${Math.round(performance.now() - startedAt)} ms`,
    )

    return rebuilt
  }

  /** One hash per deploy: its index field and one field per part, by hash. */
  private sharedKey() {
    return this.shareBuilt ? snapshotPartsKey(this.buildId) : null
  }

  /**
   * The shared snapshot, when its parts make up `version`. The index is a small field of its
   * own, so the parts are downloaded only when they are the ones wanted.
   */
  private async readBuilt(version: string | null): Promise<Aggregation | null> {
    const key = this.sharedKey()
    if (!key || version == null) return null

    try {
      const [stored] = await this.cache.readSharedFields(key, [SNAPSHOT_INDEX_FIELD])
      const shared: unknown = typeof stored === "string" ? JSON.parse(await gunzip(stored)) : null
      if (!isSharedIndex(shared) || shared.version !== version) return null

      const hashes = partHashes(shared.index)
      const values = await this.cache.readSharedFields(key, hashes)
      const bodies = new Map<string, string>()
      for (const [position, value] of values.entries()) {
        if (typeof value !== "string") return null
        bodies.set(hashes[position], await gunzip(value))
      }
      const snapshot = joinSnapshot(shared.index, bodies)
      if (!snapshot) return null

      this.sharedVersion = version
      return {
        version,
        snapshot,
        derivation: null,
        report: null,
        parts: Promise.resolve({ index: shared.index, bodies }),
      }
    } catch (error) {
      console.warn("[aggregator] the shared snapshot couldn't be read:", error)
      return null
    }
  }

  /**
   * Uploads the parts the shared hash lacks and the index naming this version, and drops the
   * parts no longer named, in one step. Only a complete build is shared; one missing a source
   * would hide it until the next build.
   */
  private async writeBuilt(aggregation: Aggregation) {
    const key = this.sharedKey()
    const { version } = aggregation
    if (!key || version.split("|").includes("none") || this.sharedVersion === version) return

    const startedAt = performance.now()
    const { index, bodies } = await this.partsOf(aggregation)
    const stored = new Set(await this.cache.sharedFieldNames(key))
    const upload: Record<string, string> = {
      [SNAPSHOT_INDEX_FIELD]: await gzip(JSON.stringify({ version, index } satisfies SharedIndex)),
    }
    for (const [hash, body] of bodies) {
      if (!stored.has(hash)) upload[hash] = await gzip(body)
    }
    const unnamed = [...stored].filter(
      (field) => field !== SNAPSHOT_INDEX_FIELD && !bodies.has(field),
    )
    await this.cache.updateSharedHash(key, upload, unnamed, SNAPSHOT_PARTS_TTL_SECONDS)
    this.sharedVersion = version
    // Logged under the request that built it only while the platform keeps the instance alive
    // past the response, so it shows whether the after-response save finishes.
    console.info(
      `[aggregator] shared ${Object.keys(upload).length - 1} of ${bodies.size} parts in ${Math.round(performance.now() - startedAt)} ms`,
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

export type { ModelEntry, ModelSnapshot, ModelVariant } from "./model-aggregator.types"
export type { SnapshotIndex } from "./snapshot-parts"
export type { MetricKey, ReasoningMode, SourceName } from "../providers"
