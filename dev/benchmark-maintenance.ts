import { CATEGORY_GRAPHS, categoryGraphSearch } from "../src/ui/lib/category-graphs"
import { METRICS, metricProviders } from "../src/ui/lib/metrics"
import { BENCHMARK_ACTIVITY_PATH, DAY_MS } from "#/packages/contracts"
import type { BenchmarkReport, ProviderName, ProvidersInfo } from "../src/server/api"
import { ProvidersService } from "../src/server/services/providers"

type Board = BenchmarkReport["benchmarks"][number]

/** The recurring investigator owns one branch per family, across upgrades and removal. */
export function maintenancePlan(report: BenchmarkReport) {
  return report.benchmarks.map((board) => ({
    branch: `maintenance/benchmark-${board.source}`,
    ...board,
  }))
}

/** The providers info as the pickers would read it with every edition of a family gone. */
function without(info: ProvidersInfo, family: ProviderName): ProvidersInfo {
  const remaining = structuredClone(info)
  for (const [id, source] of Object.entries(remaining.sources))
    if (id === family || id.startsWith(`${family}@`)) source.archived = true
  return remaining
}

/**
 * What stands in the way of deleting a board outright: it isn't due, or other boards and graph
 * tabs still depend on it. An empty list means the removal PR can delete the source.
 */
export function removalBlockers(board: Board, info: ProvidersInfo, discontinued?: string) {
  const blockers: Array<string> = []
  if (board.action !== "removal-review" && !discontinued) blockers.push("No removal review due")
  if (discontinued && new URL(discontinued).protocol !== "https:")
    blockers.push("Supply the publisher's HTTPS discontinuation notice")
  const dependants = ProvidersService.names.filter(
    (id) => id !== board.source && ProvidersService.taskCostsFrom(id) === board.source,
  )
  if (dependants.length)
    blockers.push(`Migrate dependent cost and duration sources first: ${dependants.join(", ")}`)
  const remaining = without(info, board.source)
  const orphaned = METRICS.filter(
    (metric) => metricProviders(metric, info).length && !metricProviders(metric, remaining).length,
  )
  if (orphaned.length) blockers.push(`Remove metrics left without a source: ${orphaned.join(", ")}`)
  const missing = CATEGORY_GRAPHS.filter((graph) => !categoryGraphSearch(graph, remaining))
  if (missing.length)
    blockers.push(`Migrate graph defaults first: ${missing.map((graph) => graph.label).join(", ")}`)
  return blockers
}

async function run() {
  const [command = "plan", name, notice] = process.argv.slice(2)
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
  if (command !== "remove" || !board) throw new Error("Expected remove and an active source id")
  const blockers = removalBlockers(board, ProvidersService.info(), notice)
  console.info(JSON.stringify({ source: board.source, branch: board.branch, blockers }, null, 2))
  if (blockers.length) process.exitCode = 1
}
if (import.meta.main) await run()
