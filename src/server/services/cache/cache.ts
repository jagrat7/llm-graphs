import { Redis } from "@upstash/redis"

import { env } from "#/env"
import {
  CHANGE_MARKER_PREFIX,
  CHECKED_SUFFIX,
  COLD_FAILURE_RETRY_MS,
  COLD_HEARTBEAT_MS,
  COLD_LOCK_SECONDS,
  COLD_POLL_MS,
  FIRST_OUTAGE_RETRY_MS,
  HELD_LOCK_RETRY_MS,
  LONGEST_OUTAGE_RETRY_MS,
  REFRESH_LOCK_SECONDS,
  SOURCE_STAMPS_KEY,
  STAMPS_CHECK_INTERVAL_MS,
} from "#/packages/contracts"

import type { BenchmarkActivity, SourceDefinition } from "../providers"

/** Deletes the lock only while it still holds the caller's token. */
const RELEASE_LOCK_SCRIPT =
  'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) end return 0'
/** Extends the lock only while it still holds the caller's token. */
const EXTEND_LOCK_SCRIPT =
  'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("expire", KEYS[1], ARGV[2]) end return 0'

/** The store couldn't answer. A missing value is null, never this. */
export class StoreUnreachableError extends Error {
  constructor(operation: string, options?: ErrorOptions) {
    super(`The cache store couldn't ${operation}`, options)
    this.name = "StoreUnreachableError"
  }
}

export type CachedPayload<T> = {
  payload: T
  /** When this content was first fetched. It moves only when the content changes. */
  fetchedAt: string
  /** When the source last confirmed this content. Absent from copies made before it was kept. */
  checkedAt?: string
  activity?: BenchmarkActivity
}

type StoredPayload<T> = Omit<CachedPayload<T>, "checkedAt">
type KeptPayload<T> = StoredPayload<T> & { checkedAt: string }

/** Every method rejects with `StoreUnreachableError` when the store can't answer. */
export interface CacheStore {
  /** Null only when the key is missing. */
  get(key: string): Promise<unknown>
  /** With `ttlSeconds`, the value expires on its own. */
  set(key: string, value: unknown, ttlSeconds?: number): Promise<void>
  getHash(key: string): Promise<Record<string, unknown> | null>
  /** The named fields' values in order, null for each the hash lacks. */
  getHashFields(key: string, fields: ReadonlyArray<string>): Promise<Array<unknown>>
  /** The hash's field names, without downloading their values. */
  getHashFieldNames(key: string): Promise<Array<string>>
  /** Sets some fields, deletes others and pushes the hash's expiry out, in one step. */
  updateHash(
    key: string,
    set: Record<string, string>,
    remove: ReadonlyArray<string>,
    ttlSeconds: number,
  ): Promise<void>
  /** Saves the value and one hash field in one step: a reader sees both or neither. */
  setWithHashField(
    key: string,
    value: unknown,
    hash: string,
    field: string,
    fieldValue: string,
  ): Promise<void>
  /**
   * Sets `key` and the hash field together, unless the field holds a newer revision than
   * `revision`. Resolves whether it wrote, so a slower publish never replaces a newer one, and a
   * copy rebuilt at the same revision can repair a missing or stale one.
   */
  setIfNewerRevision(
    key: string,
    value: unknown,
    hash: string,
    field: string,
    revision: number,
  ): Promise<boolean>
  /** Sets only the fields the hash lacks, so it never replaces a value written since. */
  fillHashFields(key: string, fields: Record<string, string>): Promise<void>
  /** Sets or, with null, deletes one field, leaving the hash's other fields as they are. */
  setHashField(key: string, field: string, value: string | null): Promise<void>
  /** Resolves a token for exactly one caller until the lock expires or is released; else null. */
  acquireLock(key: string, ttlSeconds: number): Promise<string | null>
  /**
   * Releases the lock only while `token` still holds it: a holder whose lock expired mid-fetch
   * must not free the lock another request has since taken.
   */
  releaseLock(key: string, token: string): Promise<void>
  /** Pushes the lock's expiry out to `ttlSeconds` from now, only while `token` still holds it. */
  extendLock(key: string, token: string, ttlSeconds: number): Promise<void>
}

/** Compares and writes in one step on the Redis server, so no other write lands in between. */
const SET_IF_NEWER = `
local held = tonumber(redis.call("HGET", KEYS[2], ARGV[2]))
if held and held > tonumber(ARGV[3]) then return 0 end
redis.call("SET", KEYS[1], ARGV[1])
redis.call("HSET", KEYS[2], ARGV[2], ARGV[3])
return 1
`

class RedisStore implements CacheStore {
  constructor(private readonly redis: Redis) {}

  private async command<T>(operation: string, run: () => Promise<T>) {
    try {
      return await run()
    } catch (cause) {
      throw new StoreUnreachableError(operation, { cause })
    }
  }

  get(key: string) {
    return this.command(`read ${key}`, () => this.redis.get(key))
  }

  async set(key: string, value: unknown, ttlSeconds?: number) {
    await this.command(`write ${key}`, () =>
      this.redis.set(key, value, ttlSeconds ? { ex: ttlSeconds } : undefined),
    )
  }

  getHash(key: string) {
    return this.command(`read ${key}`, () => this.redis.hgetall<Record<string, unknown>>(key))
  }

  async getHashFields(key: string, fields: ReadonlyArray<string>) {
    if (fields.length === 0) return []
    const values = await this.command(`read ${key}`, () =>
      this.redis.hmget<Record<string, unknown>>(key, ...fields),
    )

    return fields.map((field) => values?.[field] ?? null)
  }

  async getHashFieldNames(key: string) {
    const names = await this.command(`read ${key}`, () => this.redis.hkeys(key))
    // The client reads an all-digit name back as a number.
    return names.map(String)
  }

  async updateHash(
    key: string,
    set: Record<string, string>,
    remove: ReadonlyArray<string>,
    ttlSeconds: number,
  ) {
    await this.command(`write ${key}`, () => {
      const transaction = this.redis.multi()
      if (Object.keys(set).length > 0) transaction.hset(key, set)
      if (remove.length > 0) transaction.hdel(key, ...remove)
      transaction.expire(key, ttlSeconds)
      return transaction.exec()
    })
  }

  async setWithHashField(
    key: string,
    value: unknown,
    hash: string,
    field: string,
    fieldValue: string,
  ) {
    await this.command(`write ${key}`, () =>
      this.redis
        .multi()
        .set(key, value)
        .hset(hash, { [field]: fieldValue })
        .exec(),
    )
  }

  async setIfNewerRevision(
    key: string,
    value: unknown,
    hash: string,
    field: string,
    revision: number,
  ) {
    const wrote = await this.command(`write ${key}`, () =>
      this.redis.eval<Array<string>, number>(
        SET_IF_NEWER,
        [key, hash],
        [JSON.stringify(value), field, String(revision)],
      ),
    )
    return wrote === 1
  }

  async fillHashFields(key: string, fields: Record<string, string>) {
    await this.command(`write ${key}`, () => {
      const pipeline = this.redis.pipeline()
      for (const [field, value] of Object.entries(fields)) pipeline.hsetnx(key, field, value)
      return pipeline.exec()
    })
  }

  async setHashField(key: string, field: string, value: string | null) {
    await this.command(`write ${key}`, () =>
      value == null ? this.redis.hdel(key, field) : this.redis.hset(key, { [field]: value }),
    )
  }

  async acquireLock(key: string, ttlSeconds: number) {
    const token = crypto.randomUUID()
    const answer = await this.command(`lock ${key}`, () =>
      this.redis.set(key, token, { nx: true, ex: ttlSeconds }),
    )

    return answer === "OK" ? token : null
  }

  async releaseLock(key: string, token: string) {
    await this.command(`unlock ${key}`, () => this.redis.eval(RELEASE_LOCK_SCRIPT, [key], [token]))
  }

  async extendLock(key: string, token: string, ttlSeconds: number) {
    await this.command(`extend ${key}`, () =>
      this.redis.eval(EXTEND_LOCK_SCRIPT, [key], [token, ttlSeconds]),
    )
  }
}

/** Stands in for Redis when it isn't configured, so local dev still caches per process. */
export class MemoryStore implements CacheStore {
  private readonly values = new Map<string, unknown>()
  private readonly locks = new Map<string, { token: string; expiresAt: number }>()

  constructor(private readonly now: () => number = () => Date.now()) {}

  async get(key: string) {
    return this.values.get(key) ?? null
  }

  async set(key: string, value: unknown) {
    this.values.set(key, value)
  }

  async getHash(key: string) {
    return this.hash(key)
  }

  async getHashFields(key: string, fields: ReadonlyArray<string>) {
    const hash = this.hash(key)
    return fields.map((field) => hash?.[field] ?? null)
  }

  async getHashFieldNames(key: string) {
    return Object.keys(this.hash(key) ?? {})
  }

  async updateHash(
    key: string,
    set: Record<string, string>,
    remove: ReadonlyArray<string>,
    _ttlSeconds?: number,
  ) {
    const kept = Object.entries(this.hash(key) ?? {}).filter(([field]) => !remove.includes(field))
    this.values.set(key, { ...Object.fromEntries(kept), ...set })
  }

  private hash(key: string) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only the hash methods write hashes
    return (this.values.get(key) as Record<string, unknown> | undefined) ?? null
  }

  async setWithHashField(
    key: string,
    value: unknown,
    hash: string,
    field: string,
    fieldValue: string,
  ) {
    this.values.set(key, value)
    this.values.set(hash, { ...this.hash(hash), [field]: fieldValue })
  }

  async setIfNewerRevision(
    key: string,
    value: unknown,
    hash: string,
    field: string,
    revision: number,
  ) {
    const held = Number(this.hash(hash)?.[field])
    if (held > revision) return false
    this.values.set(key, value)
    this.values.set(hash, { ...this.hash(hash), [field]: String(revision) })
    return true
  }

  async fillHashFields(key: string, fields: Record<string, string>) {
    this.values.set(key, { ...fields, ...this.hash(key) })
  }

  async setHashField(key: string, field: string, value: string | null) {
    const { [field]: _replaced, ...rest } = this.hash(key) ?? {}
    this.values.set(key, value == null ? rest : { ...rest, [field]: value })
  }

  async acquireLock(key: string, ttlSeconds: number) {
    const now = this.now()
    if ((this.locks.get(key)?.expiresAt ?? 0) > now) return null

    const token = crypto.randomUUID()
    this.locks.set(key, { token, expiresAt: now + ttlSeconds * 1000 })
    return token
  }

  async releaseLock(key: string, token: string) {
    if (this.locks.get(key)?.token === token) this.locks.delete(key)
  }

  async extendLock(key: string, token: string, ttlSeconds: number) {
    const lock = this.locks.get(key)
    if (lock?.token === token && lock.expiresAt > this.now()) {
      lock.expiresAt = this.now() + ttlSeconds * 1000
    }
  }
}

const memoryStore = new MemoryStore()
/** Fetches running in this process, so concurrent reads share one upstream request. */
const inFlight = new Map<string, Promise<unknown>>()

function defaultStore(): CacheStore {
  const token = env.UPSTASH_REDIS_REST_TOKEN
  const url = env.UPSTASH_REDIS_REST_URL

  return token && url ? new RedisStore(new Redis({ token, url })) : memoryStore
}

let processCache: SourceCache | undefined

/** One per server process, so every service shares its copies in memory and its stamp reads. */
export function sharedSourceCache() {
  processCache ??= new SourceCache()
  return processCache
}

/** Swaps the shared cache for tests; undefined forgets the swap. */
export function useSourceCache(swapped: SourceCache | undefined) {
  processCache = swapped
}

function later(time: string, other: string | undefined) {
  return other != null && Date.parse(other) > Date.parse(time) ? other : time
}

function unlessUnreachable(error: unknown) {
  if (!(error instanceof StoreUnreachableError)) throw error
}

/**
 * Keeps each source's last good payload with no expiry, in the store and in this process. Reads
 * answer from the copy in memory while the source's stamp still names it, so a payload is
 * downloaded once per change; once it is older than the source's refresh window, one background
 * refresh starts. A refresh that finds the same content saves only the time it checked.
 */
export class SourceCache {
  private resolvedStore: CacheStore | undefined
  private readonly kept = new Map<string, KeptPayload<unknown>>()
  private stamped: { at: number; fields: Record<string, string> } | undefined
  private readingStamps: Promise<Record<string, string>> | undefined
  private outage: { failures: number; retryAt: number } | undefined
  private readonly lockRetryAt = new Map<string, number>()
  private readonly coldRetryAt = new Map<string, number>()
  /** Sources the store had no copy of when last asked. Any copy saved since comes with a stamp. */
  private readonly absent = new Set<string>()

  constructor(
    store?: CacheStore,
    private readonly now: () => number = Date.now,
  ) {
    this.resolvedStore = store
  }

  /** Resolved on first use: the router module also loads in the client bundle, which has no env. */
  private get store() {
    this.resolvedStore ??= defaultStore()

    return this.resolvedStore
  }

  /**
   * With the store unreachable it answers from memory, or fetches the source once for this
   * process when it holds nothing.
   */
  async read<T>(
    source: SourceDefinition<T>,
    background: (task: Promise<unknown>) => void = (task) => void task,
  ): Promise<CachedPayload<T> | null> {
    try {
      const cached = (await this.knownAbsent(source)) ? null : await this.stored(source)
      if (cached) {
        if (this.isStale(source, cached)) background(this.refreshInBackground(source))
        return cached
      }

      const kept = this.keptCopy(source)
      if (!kept && !source.fillsInBackground) {
        if (this.now() < (this.coldRetryAt.get(source.cacheKey) ?? 0)) return null
        const filled = await this.fillCold(source)
        if (!filled) this.coldRetryAt.set(source.cacheKey, this.now() + COLD_FAILURE_RETRY_MS)
        return filled
      }
      background(this.refreshInBackground(source))
      return kept
    } catch (error) {
      unlessUnreachable(error)
      return this.keptCopy(source) ?? this.fetchForThisProcess(source)
    }
  }

  /** A fetch that fails while the store is unreachable isn't tried again until the store is. */
  private async fetchForThisProcess<T>(source: SourceDefinition<T>) {
    if (this.now() < (this.coldRetryAt.get(source.cacheKey) ?? 0)) return null

    const fetched = await this.refreshNow(source)
    if (!fetched) {
      this.coldRetryAt.set(
        source.cacheKey,
        this.outage?.retryAt ?? this.now() + FIRST_OUTAGE_RETRY_MS,
      )
    }

    return fetched
  }

  /**
   * Each source's stamp, from one small read: when its stored content was first fetched. It moves
   * only when the content changes, and a source never stored has none.
   */
  async stamps(sources: ReadonlyArray<SourceDefinition<unknown>>) {
    const fields = await this.recentStamps()

    return Object.fromEntries(
      sources.map((source) => [source.cacheKey, fields[source.cacheKey] ?? null]),
    )
  }

  /** Starts the background refresh `read` would, from the stamps last read, without reading the copy. */
  refreshIfStale<T>(source: SourceDefinition<T>) {
    const fields = this.stamped?.fields
    const fetchedAt = fields?.[source.cacheKey]
    if (!fields || !fetchedAt) return

    const checkedAt = later(fetchedAt, fields[source.cacheKey + CHECKED_SUFFIX])
    if (this.isStale(source, { fetchedAt, checkedAt })) void this.refreshInBackground(source)
  }

  /**
   * Fetches and stores a new copy now, for a caller that knows the source changed. A refresh
   * already running may have started before the change, so it waits for that one and joins only
   * a refresh that started after it.
   */
  async refreshNow<T>(source: SourceDefinition<T>): Promise<CachedPayload<T> | null> {
    const running = inFlight.get(source.cacheKey)
    if (running) await running.catch(() => null)

    const next = inFlight.get(source.cacheKey)
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- keyed by this source
    if (next && next !== running) return (await next) as CachedPayload<T> | null
    return this.refresh(source)
  }

  /**
   * Names the latest change to a record kept outside this cache, or null before its first. It
   * comes with the stamps, so another instance's change shows within seconds at no extra read.
   */
  async changeMarker(record: string) {
    return (await this.recentStamps())[CHANGE_MARKER_PREFIX + record] ?? null
  }

  /** Tells every instance the record changed, and answers the new marker. */
  async markChanged(record: string) {
    const marker = `${new Date(this.now()).toISOString()}#${crypto.randomUUID()}`
    await this.store.setHashField(SOURCE_STAMPS_KEY, CHANGE_MARKER_PREFIX + record, marker)
    if (this.stamped) this.stamped.fields[CHANGE_MARKER_PREFIX + record] = marker

    return marker
  }

  /**
   * Saves a shared copy of a record kept elsewhere and its marker in one step, so an instance that
   * sees the marker finds the copy it names.
   */
  async publish(key: string, value: unknown, record: string, revision: number) {
    const field = CHANGE_MARKER_PREFIX + record
    const wrote = await this.store.setIfNewerRevision(
      key,
      value,
      SOURCE_STAMPS_KEY,
      field,
      revision,
    )
    if (wrote && this.stamped) this.stamped.fields[field] = String(revision)
    return wrote
  }

  /** A value shared across instances. */
  async readShared(key: string) {
    return this.store.get(key)
  }

  async readSharedHash(key: string) {
    return this.store.getHash(key)
  }

  /** Sets only the fields a shared hash lacks, so it never replaces a value written since. */
  async fillSharedHash(key: string, fields: Record<string, string>) {
    await this.store.fillHashFields(key, fields)
  }

  /** Some fields of a shared hash, null for each it lacks. */
  async readSharedFields(key: string, fields: ReadonlyArray<string>) {
    return this.store.getHashFields(key, fields)
  }

  async sharedFieldNames(key: string) {
    return this.store.getHashFieldNames(key)
  }

  /** Sets and deletes fields of a shared hash, which expires `ttlSeconds` after the last update. */
  async updateSharedHash(
    key: string,
    set: Record<string, string>,
    remove: ReadonlyArray<string>,
    ttlSeconds: number,
  ) {
    await this.store.updateHash(key, set, remove, ttlSeconds)
  }

  /** Sets or, with null, deletes one field of a shared hash. */
  async writeSharedHashField(key: string, field: string, value: string | null) {
    await this.store.setHashField(key, field, value)
  }

  private isStale<T>(source: SourceDefinition<T>, copy: { fetchedAt: string; checkedAt?: string }) {
    return this.now() - Date.parse(copy.checkedAt ?? copy.fetchedAt) > source.refreshWindowMs
  }

  private readStamps() {
    this.readingStamps ??= this.pollStamps().finally(() => {
      this.readingStamps = undefined
    })

    return this.readingStamps
  }

  private async recentStamps() {
    if (this.stamped && this.now() - this.stamped.at < STAMPS_CHECK_INTERVAL_MS) {
      return this.stamped.fields
    }

    return this.readStamps()
  }

  /** After a failed read it waits longer each time before asking the store again. */
  private async pollStamps() {
    if (this.outage && this.now() < this.outage.retryAt) {
      throw new StoreUnreachableError(`be asked for ${SOURCE_STAMPS_KEY} again yet`)
    }

    try {
      const stored = (await this.store.getHash(SOURCE_STAMPS_KEY)) ?? {}
      const fields: Record<string, string> = {}
      for (const [field, value] of Object.entries(stored)) {
        // Upstash answers a field that reads as a number, such as a revision, as a number.
        if (typeof value === "string" || typeof value === "number") fields[field] = String(value)
      }
      this.outage = undefined
      this.stamped = { at: this.now(), fields }

      return fields
    } catch (error) {
      unlessUnreachable(error)
      const failures = (this.outage?.failures ?? 0) + 1
      const wait = Math.min(FIRST_OUTAGE_RETRY_MS * 2 ** (failures - 1), LONGEST_OUTAGE_RETRY_MS)
      this.outage = { failures, retryAt: this.now() + wait }
      console.warn(
        `[source-cache] the store is unreachable, so memory answers for ${wait / 1000} s:`,
        error,
      )
      throw error
    }
  }

  private keptCopy<T>(source: SourceDefinition<T>) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- kept under this source's key
    return (this.kept.get(source.cacheKey) as KeptPayload<T> | undefined) ?? null
  }

  private keep<T>(source: SourceDefinition<T>, copy: KeptPayload<T>) {
    this.kept.set(source.cacheKey, copy)
    return copy
  }

  /**
   * A request needn't ask the store for a copy it lacked last time while no stamp names one:
   * every save stamps its copy. Fills and refreshes still look, in case a copy came unstamped.
   */
  private async knownAbsent<T>(source: SourceDefinition<T>) {
    const stamps = await this.recentStamps()
    return (
      stamps[source.cacheKey] == null && !this.keptCopy(source) && this.absent.has(source.cacheKey)
    )
  }

  /** The store's copy: the one in memory while the stamp names it, a download otherwise. */
  private async stored<T>(source: SourceDefinition<T>): Promise<KeptPayload<T> | null> {
    const stamps = await this.recentStamps()
    const stamp = stamps[source.cacheKey]
    const checked = stamps[source.cacheKey + CHECKED_SUFFIX]
    const kept = this.keptCopy(source)
    if (kept && kept.fetchedAt === stamp) {
      const checkedAt = later(kept.checkedAt, checked)
      return checkedAt === kept.checkedAt ? kept : this.keep(source, { ...kept, checkedAt })
    }

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only this source writes its key
    const cached = (await this.store.get(source.cacheKey)) as StoredPayload<T> | null
    if (!cached) {
      if (stamp == null) this.absent.add(source.cacheKey)
      return null
    }
    this.absent.delete(source.cacheKey)
    if (stamp == null) this.stampUnstamped(source, cached.fetchedAt)
    else if (this.stamped && Date.parse(cached.fetchedAt) > Date.parse(stamp)) {
      // A copy saved since the stamps were read; without this the next reads download it again.
      this.stamped.fields[source.cacheKey] = cached.fetchedAt
    }

    return this.keep(source, {
      ...cached,
      checkedAt: cached.fetchedAt === stamp ? later(cached.fetchedAt, checked) : cached.fetchedAt,
    })
  }

  /**
   * Stamps a copy stored before stamps existed. A refresh can save a newer copy and stamp after
   * this read, so an existing stamp is never replaced.
   */
  private stampUnstamped<T>(source: SourceDefinition<T>, fetchedAt: string) {
    if (this.stamped) this.stamped.fields[source.cacheKey] ??= fetchedAt
    this.store
      .fillHashFields(SOURCE_STAMPS_KEY, { [source.cacheKey]: fetchedAt })
      .catch(unlessUnreachable)
      .catch((error: unknown) => console.warn(`[source-cache] ${source.name} stamp failed:`, error))
  }

  private lockKey<T>(source: SourceDefinition<T>) {
    return `${source.cacheKey}:lock`
  }

  /**
   * With nothing cached, one request fetches behind the lock and the rest wait for its copy,
   * so a cold start never multiplies requests to a rate-limited source. A waiter waits as long
   * as the lock is held, however slow the fetch, and takes its own turn once the lock frees up
   * with nothing stored: the fetch failed, or its holder died and stopped extending the lock.
   */
  private async fillCold<T>(source: SourceDefinition<T>): Promise<CachedPayload<T> | null> {
    const lockKey = this.lockKey(source)

    // Unbounded on purpose: a live holder keeps the lock only while its fetch runs, and a dead
    // one's lock frees within COLD_LOCK_SECONDS.
    for (;;) {
      const running = inFlight.get(source.cacheKey)
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- keyed by this source
      if (running) return (await running) as CachedPayload<T> | null

      const token = await this.store.acquireLock(lockKey, COLD_LOCK_SECONDS)
      if (token) {
        const heartbeat = setInterval(
          () => void this.store.extendLock(lockKey, token, COLD_LOCK_SECONDS).catch(() => {}),
          COLD_HEARTBEAT_MS,
        )

        try {
          return await this.refresh(source)
        } finally {
          clearInterval(heartbeat)
          // A failed cold fetch has nothing to protect, so the next request may try again.
          await this.store.releaseLock(lockKey, token).catch(() => {})
        }
      }

      await new Promise((resolve) => setTimeout(resolve, COLD_POLL_MS))
      const cached = await this.stored(source)
      if (cached) return cached
    }
  }

  private async refreshInBackground<T>(source: SourceDefinition<T>) {
    if (inFlight.has(source.cacheKey)) return
    if (this.now() < (this.lockRetryAt.get(source.cacheKey) ?? 0)) return
    this.lockRetryAt.set(source.cacheKey, this.now() + HELD_LOCK_RETRY_MS)

    try {
      // Left to expire rather than released, so a failed refresh isn't retried on every read.
      const token = await this.store.acquireLock(this.lockKey(source), REFRESH_LOCK_SECONDS)
      if (!token) return

      this.lockRetryAt.set(source.cacheKey, this.now() + REFRESH_LOCK_SECONDS * 1000)
      await this.refresh(source)
    } catch (error) {
      console.warn(`[source-cache] ${source.name} refresh failed:`, error)
    }
  }

  private refresh<T>(source: SourceDefinition<T>): Promise<CachedPayload<T> | null> {
    const running = this.fetchAndStore(source).finally(() => inFlight.delete(source.cacheKey))
    inFlight.set(source.cacheKey, running)

    return running
  }

  /**
   * A failed fetch leaves the stored copy untouched, and so does one that finishes after a newer
   * copy landed: an older response never overwrites fresher data. Content the store already
   * holds isn't written again, so its stamp stays and nothing downstream rebuilds.
   */
  private async fetchAndStore<T>(source: SourceDefinition<T>): Promise<CachedPayload<T> | null> {
    const startedAt = this.now()
    let payload: T
    let prior = this.keptCopy(source)
    try {
      if (
        source.tracksEditions &&
        (!prior || prior.fetchedAt !== this.stamped?.fields[source.cacheKey])
      ) {
        prior = await this.stored(source).catch((error: unknown) => {
          unlessUnreachable(error)
          return this.keptCopy(source)
        })
      }
      payload = await source.fetchPayload(source.tracksEditions ? prior?.payload : undefined)
    } catch (error) {
      console.warn(`[source-cache] ${source.name} refresh failed:`, error)
      return null
    }

    let stored: KeptPayload<T> | null = null
    let reachable = true
    try {
      await this.readStamps()
      stored = await this.stored(source)
    } catch (error) {
      unlessUnreachable(error)
      reachable = false
    }

    const kept = this.keptCopy(source)
    try {
      source.validatePayload?.(payload, (stored ?? kept)?.payload)
    } catch (error) {
      console.warn(`[source-cache] ${source.name} refresh failed:`, error)
      return null
    }

    if (stored && Date.parse(stored.fetchedAt) > startedAt) return stored
    if (source.tracksEditions && stored && stored.fetchedAt !== prior?.fetchedAt) return stored

    const checkedAt = new Date(this.now()).toISOString()
    const current = reachable ? stored : kept
    if (current && JSON.stringify(current.payload) === JSON.stringify(payload)) {
      if (reachable) await this.saveCheck(source, checkedAt)
      return this.keep(source, { ...current, checkedAt })
    }

    const activity = source.trackActivity?.(payload, checkedAt, current)
    const entry = { payload, fetchedAt: checkedAt, ...(activity && { activity }) }
    if (reachable) await this.save(source, entry)
    return this.keep(source, { ...entry, checkedAt })
  }

  private async saveCheck<T>(source: SourceDefinition<T>, checkedAt: string) {
    const field = source.cacheKey + CHECKED_SUFFIX
    try {
      await this.store.setHashField(SOURCE_STAMPS_KEY, field, checkedAt)
      if (this.stamped) this.stamped.fields[field] = checkedAt
    } catch (error) {
      unlessUnreachable(error)
      console.warn(`[source-cache] ${source.name} check wasn't saved:`, error)
    }
  }

  private async save<T>(source: SourceDefinition<T>, entry: StoredPayload<T>) {
    try {
      // Together, so a stamp never names an older copy than the one stored.
      await this.store.setWithHashField(
        source.cacheKey,
        entry,
        SOURCE_STAMPS_KEY,
        source.cacheKey,
        entry.fetchedAt,
      )
      if (this.stamped) this.stamped.fields[source.cacheKey] = entry.fetchedAt
    } catch (error) {
      unlessUnreachable(error)
      console.warn(`[source-cache] ${source.name} copy wasn't saved:`, error)
    }
  }
}
