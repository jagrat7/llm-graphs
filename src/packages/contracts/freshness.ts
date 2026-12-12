import { DAY_MS, MINUTE_MS, SECOND_MS } from "./time"

/**
 * The longest a server answers from memory before it reads Redis's stamps hash to see whether
 * anything changed elsewhere: another server, a deploy that overlaps this one, or a script.
 * Changes a server makes itself show at once. Checks happen only while requests arrive.
 */
export const STAMPS_CHECK_INTERVAL_MS = 10 * SECOND_MS

/** With Redis unreachable, the first wait before asking again; each failure doubles it. */
export const FIRST_OUTAGE_RETRY_MS = 5 * SECOND_MS
export const LONGEST_OUTAGE_RETRY_MS = 5 * MINUTE_MS

/**
 * Longer than the slowest fetch (AA pages through its whole list), so a second refresh can't
 * start while the first is still running. A failed background refresh retries once it expires.
 */
export const REFRESH_LOCK_SECONDS = 5 * 60
/**
 * A cold fetch holds a short lock and keeps extending it while it runs, so a slow fetch keeps
 * its lock but one whose holder died frees it quickly for a waiting request.
 */
export const COLD_LOCK_SECONDS = 30
export const COLD_HEARTBEAT_MS = 10 * SECOND_MS
/** How often a request waiting on another's cold fetch looks for its copy. */
export const COLD_POLL_MS = 500
/** The shortest gap between one server's background refreshes of one source, whether or not it got the lock. */
export const HELD_LOCK_RETRY_MS = 30 * SECOND_MS
/**
 * How long a server waits after a failed cold fetch before trying again, so a source with nothing
 * stored that keeps failing (a missing key, a site that is down) isn't fetched, locked and read
 * on every request.
 */
export const COLD_FAILURE_RETRY_MS = MINUTE_MS

/** How long a snapshot version a rebuild couldn't reach is left alone, so a source that can't be read isn't asked on every check. */
export const UNREACHED_VERSION_RETRY_MS = MINUTE_MS
/** How long a failed restore of the graph pins from Neon waits before trying again. */
export const PINS_RESTORE_RETRY_MS = MINUTE_MS
/** How long a failed load of the examples from Neon, or a failed catch-up, waits before trying again. */
export const EXAMPLES_VIEW_RETRY_MS = MINUTE_MS

export const BENCHMARK_REVIEW_MS = 30 * DAY_MS
export const BENCHMARK_REMOVAL_MS = 60 * DAY_MS
export const BENCHMARK_MIN_MODELS = 5
export const BENCHMARK_MIN_COVERAGE = 0.5
/** Allow one missed refresh before treating a feed as overdue. */
export const BENCHMARK_OVERDUE_WINDOWS = 2
export const BENCHMARK_ARCHIVE_PARAM = "archive"
export const BENCHMARK_ACTIVITY_PATH = "/api/models/benchmarks"
