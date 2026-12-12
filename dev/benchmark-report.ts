import {
  BENCHMARK_ACTIVITY_PATH,
  BENCHMARK_REVIEW_MS,
  BENCHMARK_REMOVAL_MS,
  DAY_MS,
} from "#/packages/contracts"
import type { BenchmarkReport } from "#/server/api"

function day(iso?: string | null) {
  return iso?.slice(0, 10) ?? "—"
}

function reportMarkdown({ asOf, benchmarks }: BenchmarkReport) {
  const rows = benchmarks
    .toSorted((a, b) => Number(b.needsReview) - Number(a.needsReview))
    .map(
      ({
        name,
        status,
        action,
        candidate,
        activity,
        publisherUpdatedAt,
        checkedAt,
        newestRelease,
        datedModels,
        models,
      }) =>
        [
          name,
          status,
          [action, candidate?.version].filter(Boolean).join(" ") || "—",
          day(activity?.modelsAddedAt),
          day(activity?.resultsChangedAt),
          day(publisherUpdatedAt),
          day(newestRelease?.date),
          `${datedModels}/${models}`,
          day(checkedAt),
        ].join(" | "),
    )
  return [
    `## Benchmark activity on ${day(asOf)} UTC`,
    "",
    `**${benchmarks.filter((board) => board.needsReview).length} of ${benchmarks.length} need review.**`,
    "",
    `Investigate after ${BENCHMARK_REVIEW_MS / DAY_MS} days without additions and review removal after ${BENCHMARK_REMOVAL_MS / DAY_MS} days. Old coverage is an early warning based on known release dates. An overdue or unavailable feed needs a separate integration check.`,
    "",
    "Benchmark | Status | Action | Models added | Results changed | Publisher update | Newest release | Dated models | Last check",
    "--- | --- | --- | --- | --- | --- | --- | --- | ---",
    ...rows,
    "",
    "A dash means no date is known. The first observation starts tracking and counts as neither a result change nor a model addition.",
  ].join("\n")
}

const endpoint = new URL(BENCHMARK_ACTIVITY_PATH, process.argv[2] ?? "https://aiempirically.fyi")
const response = await fetch(endpoint)
if (!response.ok) throw new Error(`Benchmark report returned ${response.status}`)
const report: BenchmarkReport = await response.json()
if (!report.benchmarks.length) throw new Error("No benchmarks in the report")
console.info(reportMarkdown(report))
if (process.env.GITHUB_ACTIONS) {
  for (const board of report.benchmarks) {
    if (board.needsReview)
      console.error(
        `::warning title=Benchmark review::${board.name} — ${board.action} (${board.status})`,
      )
    const updated = board.activity?.resultsChangedAt
    if (updated && Date.parse(report.asOf) - Date.parse(updated) < DAY_MS) {
      const change = board.activity?.modelsAddedAt === updated ? "New models" : "Results changed"
      console.error(`::notice title=${change}::${board.name}`)
    }
  }
}
