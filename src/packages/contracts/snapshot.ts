import { SECOND_MS } from "./time"

/** Names the parts of the snapshot being served. */
export const SNAPSHOT_INDEX_PATH = "/api/models/snapshot-index"

/** One part of the snapshot, named by a hash of its content, so its address never serves anything else. */
export function snapshotPartPath(hash: string) {
  return `/api/models/snapshot-part/${hash}`
}

/** A part's hash: the first 16 bytes of the SHA-256 of its JSON, in hex. */
export const PART_HASH_BYTES = 16
export const PART_HASH_PATTERN = /^[0-9a-f]{32}$/

/**
 * How many versions' parts the server still serves once newer ones replace them, so a page that
 * read an older index can still fetch its parts.
 */
export const SERVED_VERSIONS = 3

/** The longest a page waits for the browser to be idle before fetching the sources off screen. */
export const BACKGROUND_PARTS_TIMEOUT_MS = 2 * SECOND_MS
