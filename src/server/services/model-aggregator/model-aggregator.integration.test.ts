import { describe, expect, it, vi } from "vitest"

import type { ModelSnapshot } from "./model-aggregator.types"
import { seededStore, service, start } from "./fixture-service"

/** One line per entry with each source's runs, so a rule change diffs as exactly the entries it moved. */
function snapshotText(snapshot: ModelSnapshot) {
  const runs = new Map<string, Record<string, Array<string>>>()
  for (const [source, variants] of Object.entries(snapshot.variants)) {
    for (const variant of variants) {
      const bySource = runs.get(variant.entryId) ?? {}
      const run = [variant.mode, variant.level, variant.harness, variant.configuration]
        .filter((part) => part != null)
        .join("/")
      bySource[source] = [...(bySource[source] ?? []), `${run}${variant.refused ? "!" : ""}`]
      runs.set(variant.entryId, bySource)
    }
  }
  const lines = snapshot.entries.map((entry) =>
    JSON.stringify({
      ...entry,
      logo: entry.vendor != null && entry.vendor in snapshot.logos,
      runs: runs.get(entry.id) ?? {},
    }),
  )

  return `${lines.join("\n")}\n`
}

describe("the snapshot service over every source's stored payload", () => {
  it("serves the committed model list, breaking no invariant", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {})
    const clock = { now: start }
    const aggregator = service(await seededStore(clock), clock)

    const snapshot = await aggregator.getSnapshot()
    const report = await aggregator.getDiagnostics()

    expect(report.failures).toEqual({
      duplicateEntryIds: [],
      emptyNames: [],
      unattachedRows: [],
      futureReleaseDates: [],
      droppedRows: [],
    })
    for (const variant of Object.values(snapshot.variants).flat()) {
      for (const value of Object.values(variant.metrics)) {
        expect(value == null || (Number.isFinite(value) && value >= 0), variant.entryId).toBe(true)
      }
    }
    await expect(snapshotText(snapshot)).toMatchFileSnapshot("./__snapshots__/models.jsonl")
  })
})
