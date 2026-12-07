import { MemoryStore, StoreUnreachableError } from "./cache"

function sizeOf(value: unknown) {
  return value == null ? 0 : JSON.stringify(value).length
}

/** Upstash parses each field that reads as JSON, so `"9"` comes back as the number 9. */
function asUpstashAnswers(hash: Record<string, unknown> | null) {
  if (!hash) return hash
  return Object.fromEntries(
    Object.entries(hash).map(([field, value]) => [
      field,
      typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value,
    ]),
  )
}

/**
 * A store for tests that counts every command and the bytes each one moves, as Upstash bills
 * them, and can be made unreachable.
 */
export class CountingStore extends MemoryStore {
  commands = 0
  bytesRead = 0
  bytesWritten = 0
  unreachable = false
  readonly valueReads: Array<string> = []
  readonly hashReads: Array<string> = []
  readonly valueWrites: Array<string> = []

  reset() {
    this.commands = 0
    this.bytesRead = 0
    this.bytesWritten = 0
    this.valueReads.length = 0
    this.hashReads.length = 0
    this.valueWrites.length = 0
  }

  private command(operation: string) {
    this.commands += 1
    if (this.unreachable) throw new StoreUnreachableError(operation)
  }

  override async get(key: string) {
    this.command(`read ${key}`)
    const value = await super.get(key)
    this.valueReads.push(key)
    this.bytesRead += sizeOf(value)
    return value
  }

  override async set(key: string, value: unknown) {
    this.command(`write ${key}`)
    this.valueWrites.push(key)
    this.bytesWritten += sizeOf(value)
    await super.set(key, value)
  }

  override async getHash(key: string) {
    this.command(`read ${key}`)
    const hash = asUpstashAnswers(await super.getHash(key))
    this.hashReads.push(key)
    this.bytesRead += sizeOf(hash)
    return hash
  }

  override async setWithHashField(
    key: string,
    value: unknown,
    hash: string,
    field: string,
    fieldValue: string,
  ) {
    this.command(`write ${key}`)
    this.valueWrites.push(key)
    this.bytesWritten += sizeOf(value) + field.length + fieldValue.length
    await super.setWithHashField(key, value, hash, field, fieldValue)
  }

  override async setIfNewerRevision(
    key: string,
    value: unknown,
    hash: string,
    field: string,
    revision: number,
  ) {
    this.command(`write ${key}`)
    this.valueWrites.push(key)
    this.bytesWritten += sizeOf(value) + field.length + String(revision).length
    return super.setIfNewerRevision(key, value, hash, field, revision)
  }

  override async fillHashFields(key: string, fields: Record<string, string>) {
    this.command(`write ${key}`)
    this.bytesWritten += sizeOf(fields)
    await super.fillHashFields(key, fields)
  }

  override async setHashField(key: string, field: string, value: string | null) {
    this.command(`write ${key}`)
    this.bytesWritten += field.length + (value?.length ?? 0)
    await super.setHashField(key, field, value)
  }

  override async acquireLock(key: string, ttlSeconds: number) {
    this.command(`lock ${key}`)
    return super.acquireLock(key, ttlSeconds)
  }

  override async releaseLock(key: string, token: string) {
    this.command(`unlock ${key}`)
    await super.releaseLock(key, token)
  }

  override async extendLock(key: string, token: string, ttlSeconds: number) {
    this.command(`extend ${key}`)
    await super.extendLock(key, token, ttlSeconds)
  }
}
