import { baseline, compareResults } from "./benchmark-activity"
import {
  METRIC_KEYS,
  type BenchmarkActivity,
  type MetricRow,
  type MetricReaders,
  type SourcePayload,
} from "./provider.types"
import { readMetrics } from "./utils"

/** Common metric validation: a new adapter only declares readers and its source-specific parser. */
export abstract class MetricProvider<TRow> {
  abstract readonly displayName: string
  abstract readonly metrics: MetricReaders<TRow>
  /** Labels and notes for an edition that measured something else, by version. */
  readonly editionMetrics?: Partial<Record<string, MetricReaders<TRow>>>
  abstract toMetricRows(payload: SourcePayload<TRow>): Array<MetricRow>

  trackActivity(
    payload: SourcePayload<TRow>,
    at: string,
    previous: {
      payload: SourcePayload<TRow>
      fetchedAt: string
      activity?: BenchmarkActivity
    } | null,
  ) {
    if (!this.metrics.score && !this.metrics.conversationalDynamics) return undefined
    if (
      !previous ||
      (payload.editions &&
        payload.editions.current.version !==
          (previous.payload.editions?.current.version ?? payload.editions.original))
    )
      return baseline(at)
    return compareResults(
      previous.activity ?? baseline(previous.fetchedAt),
      this.toMetricRows(previous.payload),
      this.toMetricRows(payload),
      at,
    )
  }

  readMetrics(row: TRow) {
    return readMetrics(this.metrics, row)
  }
  validatePayload(payload: SourcePayload<TRow>) {
    const populated = new Set(
      payload.rows.flatMap((row) => {
        const values = this.readMetrics(row)
        return METRIC_KEYS.filter((key) => values[key] != null)
      }),
    )
    const empty = METRIC_KEYS.filter((key) => this.metrics[key] && !populated.has(key))
    if (empty.length > 0)
      throw new Error(`${this.displayName} has no valid measurements for: ${empty.join(", ")}`)
  }
}
