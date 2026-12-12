import { RiHistoryLine } from "@remixicon/react"
import { useQuery } from "@tanstack/react-query"
import { useState } from "react"

import type { BenchmarkReport } from "#/server/api"

import {
  BENCHMARK_ACTIVITY_PATH,
  BENCHMARK_REVIEW_MS,
  DAY_MS,
  MINUTE_MS,
} from "#/packages/contracts"
import { SourceLogo } from "#/ui/components/source-logo"
import { Button } from "#/ui/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "#/ui/components/ui/popover"
import { ageRange, shortAge, sourceAges } from "#/ui/lib/data-age"
import { snapshotIndexQuery } from "#/ui/lib/model-snapshot"
import { useProvidersInfo } from "#/ui/lib/use-providers-info"

type Benchmark = BenchmarkReport["benchmarks"][number]

async function fetchActivity(): Promise<BenchmarkReport> {
  const response = await fetch(BENCHMARK_ACTIVITY_PATH)
  if (!response.ok) throw new Error("Benchmark activity unavailable")
  return response.json()
}

function activityLabel({
  status,
  activity,
  newestRelease,
  publisherUpdatedAt,
  candidate,
  action,
}: Benchmark) {
  const days = BENCHMARK_REVIEW_MS / DAY_MS
  if (action === "removal-review") return "Awaiting removal review"
  if (candidate)
    return candidate.reason === "adapter"
      ? `Edition ${candidate.version} needs an adapter update`
      : `Watching ${candidate.version} · ${candidate.models} models`
  if (status === "unavailable") return "No data available"
  if (status === "overdue") return "Check overdue · showing saved results"
  if (status === "inactive") return `No result changes in ${days} days`
  const details = []
  if (status === "old-coverage") details.push(`Newest known model released ${newestRelease?.date}`)
  if (status === "no-new-models") details.push(`No new models in ${days} days`)
  else if (activity?.modelsAddedAt)
    details.push(`Models added ${activity.modelsAddedAt.slice(0, 10)}`)
  if (activity?.resultsChangedAt && activity.resultsChangedAt !== activity.modelsAddedAt) {
    details.push(`Results changed ${activity.resultsChangedAt.slice(0, 10)}`)
  }
  if (details.length) return details.join(" · ")
  if (publisherUpdatedAt) return `Publisher update ${publisherUpdatedAt.slice(0, 10)}`
  return activity ? `Tracking since ${activity.trackingSince.slice(0, 10)}` : null
}

/** The chart already loaded the check times. Only opening the popover asks for activity. */
export function DataAge() {
  const [open, setOpen] = useState(false)
  const { data: report, isError } = useQuery({
    queryKey: ["models", "benchmark-activity"],
    queryFn: fetchActivity,
    enabled: open,
    staleTime: MINUTE_MS,
  })
  const { data: index } = useQuery({ ...snapshotIndexQuery, enabled: false })
  const info = useProvidersInfo()
  const [now] = useState(Date.now)
  if (!index) return null

  const ages = sourceAges(
    { ...index.fetchedAt, ...report?.checks },
    info.displayNames,
    report ? Date.parse(report.asOf) : now,
  )
  const known = ages
    .filter((source) => !info.sources[source.logo]?.retired)
    .flatMap((source) => (source.ageMs === null ? [] : [source.ageMs]))
  const range = known.length ? ageRange(Math.min(...known), Math.max(...known)) : null
  const boards = new Map<string, Benchmark>(report?.benchmarks.map((item) => [item.source, item]))
  const priority = (key: string) => (boards.get(key)?.needsReview ? 1 : 0)
  const rows = ages
    .filter((source) => !info.sources[source.logo]?.retired)
    .toSorted((a, b) => priority(b.key) - priority(a.key))

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        openOnHover
        delay={150}
        render={
          <Button
            variant="ghost"
            size="sm"
            aria-label={range ? `Benchmark activity, checked ${range}` : "Benchmark activity"}
            className="text-muted-foreground/85 hover:text-foreground max-sm:h-control-lg gap-1.5 font-normal tabular-nums [&_svg]:size-3.5!"
          />
        }
      >
        <RiHistoryLine aria-hidden="true" />
        {/* The server and the browser can round the age a minute apart. */}
        <span>
          {range && <span className="max-sm:hidden">Checked </span>}
          <span suppressHydrationWarning>{range ?? "No data"}</span>
        </span>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        className="w-[min(23rem,calc(100vw-2rem))] gap-0 p-1.5"
      >
        <div className="border-border flex items-center justify-between border-b px-2 py-1.5 font-medium">
          <span>Benchmark activity</span>
          <span>Checked</span>
        </div>
        {!report && (
          <p className="text-muted-foreground px-2 py-1.5" role="status">
            {isError ? "Activity unavailable. Showing saved check times." : "Loading activity…"}
          </p>
        )}
        <ul className="max-h-[min(24rem,60svh)] overflow-y-auto overscroll-contain">
          {rows.map((source) => {
            const benchmark = boards.get(source.key)
            return (
              <li key={source.key} className="flex items-baseline gap-2 px-2 py-1.5">
                <SourceLogo source={source.logo} className="size-3 shrink-0" />
                <div className="flex-1">
                  <span>{benchmark?.name ?? source.name}</span>
                  {benchmark && (
                    <p className="text-muted-foreground text-xs">{activityLabel(benchmark)}</p>
                  )}
                </div>
                <span className="text-muted-foreground tabular-nums">
                  {source.ageMs === null ? "—" : shortAge(source.ageMs)}
                </span>
              </li>
            )
          })}
        </ul>
      </PopoverContent>
    </Popover>
  )
}
