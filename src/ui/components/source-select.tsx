import { useProvidersInfo } from "#/ui/lib/use-providers-info"
import type { Metric } from "#/ui/lib/metrics"
import type { ProviderName } from "#/server/api"
import type { CategoryKey } from "#/ui/lib/category-graphs"

import { SourceLogo } from "#/ui/components/source-logo"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "#/ui/components/ui/select"
import { tabSources } from "#/ui/lib/category-graphs"
import { METRIC_CONFIG, metricProviders } from "#/ui/lib/metrics"
import { isSource, sourceLabel } from "#/ui/lib/sources"
import { cn } from "#/ui/lib/utils"

/**
 * "via" is the shared left edge of every row, so it carries no padding — the
 * inset belongs to what follows it, matching the select trigger's own `px-2`
 * so the marks line up whether the row is a control or plain attribution.
 */
const VIA_ROW_CLASS = "text-muted-foreground text-control flex items-center gap-1.5"

/**
 * A metric published by a single provider has no choice to offer, so it reads as
 * plain attribution. Only a genuinely contested metric becomes a control.
 */
export function SourceSelect({
  axis,
  metric,
  value,
  onChange,
  className,
  disabled = false,
  graph = null,
}: {
  axis: string
  metric: Metric
  value: ProviderName
  onChange: (source: ProviderName) => void
  className?: string
  disabled?: boolean
  /** The graph tab the chart is on; given, only that tab's benchmarks are offered. */
  graph?: CategoryKey | null
}) {
  const info = useProvidersInfo()
  const sources = tabSources(metricProviders(metric, info), graph, info)

  const previous = tabSources(
    info.metricProviders[METRIC_CONFIG[metric].dataKey],
    graph,
    info,
  ).filter((id) => info.sources[id].archived && !info.sources[id].retired)
  if (
    metric === "cost" ||
    metric === "duration" ||
    (sources.length + previous.length < 2 && sources.includes(value))
  ) {
    return (
      <p className={cn(VIA_ROW_CLASS, className)}>
        <span aria-hidden="true">via</span>
        {/* The transparent border matches the trigger's, so marks line up across rows. */}
        <span className="min-h-control-lg flex items-center gap-1.5 truncate border border-transparent px-2">
          <SourceLogo source={value} className="size-3" />
          <span className="truncate">{sourceLabel(value, info)}</span>
        </span>
      </p>
    )
  }

  return (
    <p className={cn(VIA_ROW_CLASS, className)}>
      <span aria-hidden="true">via</span>
      <Select
        value={value}
        onValueChange={(source) => {
          if (source != null && isSource(source, info)) onChange(source)
        }}
        disabled={disabled}
      >
        {/* Bare until hovered. The fills are `!` so they also beat the trigger's dark-only ones. */}
        <SelectTrigger
          size="lg"
          aria-label={`${axis}-axis data source`}
          className="text-muted-foreground hover:border-input hover:bg-muted! hover:text-foreground min-w-0 gap-1.5 border-transparent bg-transparent! px-2 shadow-none"
        >
          {/* Base UI resolves the label from the raw value, so the mark is rendered here. */}
          {/* The trigger lays the value out as a flex row, which kills the registry's
              `line-clamp`; the label carries its own truncation instead. */}
          <SelectValue className="min-w-0">
            {(selected: ProviderName) => (
              <>
                <SourceLogo source={selected} className="size-3" />
                <span className="truncate">{sourceLabel(selected, info)}</span>
              </>
            )}
          </SelectValue>
        </SelectTrigger>
        <SelectContent
          alignItemWithTrigger={false}
          align="start"
          className="w-max max-w-(--available-width) min-w-(--anchor-width) duration-200 ease-out motion-reduce:animate-none"
        >
          {/* A menu that reads louder than the trigger that opened it inverts the
              hierarchy, so the items ride the same annotation step. */}
          {[sources, previous].map(
            (items, index) =>
              items.length > 0 && (
                <SelectGroup key={index === 0 ? "current" : "previous"}>
                  {index === 1 && <SelectLabel>Previous versions</SelectLabel>}
                  {items.map((source) => (
                    <SelectItem
                      key={source}
                      value={source}
                      data-axis={axis}
                      data-source-category={info.sources[source].category}
                      className="pr-7"
                    >
                      <SourceLogo source={source} className="size-3" />
                      {sourceLabel(source, info)}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ),
          )}
        </SelectContent>
      </Select>
    </p>
  )
}
