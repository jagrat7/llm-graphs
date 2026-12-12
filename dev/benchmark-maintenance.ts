import { CATEGORY_GRAPHS, categoryGraphSearch } from "../src/ui/lib/category-graphs"
import { writeFile } from "node:fs/promises"
import { BENCHMARK_ACTIVITY_PATH, BENCHMARK_ARCHIVE_PARAM, DAY_MS } from "#/packages/contracts"
import type { BenchmarkReport } from "../src/server/api"
import type { MetricSourceInput } from "../src/server/services/model-aggregator/model-aggregator.types"
import {
  ProvidersService,
  type MetricSource,
  type SourcePayload,
} from "../src/server/services/providers"
import { hasResult } from "../src/server/services/providers/benchmark-activity"
import { retiredBoards } from "../src/server/services/providers/retired"

type Board = BenchmarkReport["benchmarks"][number]

/** The recurring investigator owns one branch per family, across upgrades and retirement. */
export function maintenancePlan(report: BenchmarkReport) {
  return report.benchmarks.map((board) => ({
    branch: `maintenance/benchmark-${board.source}`,
    ...board,
  }))
}

/** A probe makes one adapter request outside the serving path. Never write its results to the cache. */
export async function revival(board: MetricSourceInput) {
  const source: MetricSource<SourcePayload<unknown>, unknown> = ProvidersService.metricSources[
    board.name
  ]
  const payload =
    source.tracksEditions && board.editions
      ? await source.fetchPayload({ rows: [], dropped: [], editions: board.editions })
      : await source.fetchPayload()
  source.validatePayload?.(payload)
  const before = new Set(
    board.rows.filter((row) => hasResult(row.metrics)).map((row) => row.sourceModelId),
  )
  const after = source.toMetricRows(payload).filter((row) => hasResult(row.metrics))
  return [...new Set(after.map((row) => row.sourceModelId).filter((id) => !before.has(id)))]
}

export function retirement(board: Board, archive: MetricSourceInput, discontinued?: string) {
  if (board.action !== "removal-review" && !discontinued) throw new Error("No removal review due")
  if (discontinued && new URL(discontinued).protocol !== "https:")
    throw new Error("Supply the publisher's notice")
  if (
    archive.name !== board.source ||
    !archive.rows.some((row) => hasResult(row.metrics)) ||
    archive.activity?.modelsAddedAt !== board.activity?.modelsAddedAt ||
    archive.activity?.trackingSince !== board.activity?.trackingSince ||
    archive.editions?.current.version !== board.edition
  )
    throw new Error("Missing scores or changed activity. Recheck the live board.")
  return archive
}

async function writeArchives(boards: ReadonlyArray<MetricSourceInput>) {
  const data = boards.toSorted((a, b) => a.name.localeCompare(b.name))
  const file = new URL("../src/server/services/providers/retired-data.ts", import.meta.url)
  await writeFile(
    file,
    `import type { MetricSourceInput } from "../model-aggregator/model-aggregator.types"\n\nexport const retiredBoards: ReadonlyArray<MetricSourceInput> = ${JSON.stringify(data, null, 2)}\n`,
  )
}

async function run() {
  const [command = "plan", name, notice] = process.argv.slice(2)
  const frozen = retiredBoards.find((board) => board.name === name)
  if (command === "probe" || command === "reinstate") {
    if (!frozen) throw new Error("No archived benchmark")
    const added = await revival(frozen)
    console.info(JSON.stringify({ source: name, added }))
    if (command === "reinstate") {
      if (!added.length) throw new Error("No new scored models")
      await writeArchives(retiredBoards.filter((board) => board !== frozen))
    }
    return
  }
  const endpoint = new URL(
    BENCHMARK_ACTIVITY_PATH,
    process.env.BENCHMARK_ORIGIN ?? "https://aiempirically.fyi",
  )
  const response = await fetch(endpoint)
  if (!response.ok) throw new Error(`Report returned ${response.status}`)
  const report: BenchmarkReport = await response.json()
  const age = Date.now() - Date.parse(report.asOf)
  if (!Number.isFinite(age) || Math.abs(age) > DAY_MS || !report.benchmarks.length)
    throw new Error("Stale or empty report")
  const plan = maintenancePlan(report)
  if (command === "plan") {
    console.info(JSON.stringify(plan, null, 2))
    return
  }
  const board = plan.find((item) => item.source === name)
  if (command !== "retire" || !board || frozen || !ProvidersService.names.includes(board.source))
    throw new Error("Expected retire and an active source id")
  endpoint.searchParams.set(BENCHMARK_ARCHIVE_PARAM, board.source)
  const archive = await fetch(endpoint)
  if (!archive.ok) throw new Error("Cannot retire without an archive")
  const data = retirement(board, await archive.json(), notice)
  const dependants = ProvidersService.names.filter(
    (id) =>
      !retiredBoards.some((item) => item.name === id) &&
      ProvidersService.taskCostsFrom(id) === board.source,
  )
  if (dependants.length)
    throw new Error(
      `Migrate dependent cost and duration sources before removal: ${dependants.join(", ")}`,
    )
  const info = ProvidersService.info()
  info.sources[board.source].retired = true
  const missing = CATEGORY_GRAPHS.filter((graph) => !categoryGraphSearch(graph, info))
  if (missing.length)
    throw new Error(
      `Migrate graph defaults before removal: ${missing.map((graph) => graph.label).join(", ")}`,
    )
  await writeArchives([...retiredBoards, data])
}
if (import.meta.main) await run()
