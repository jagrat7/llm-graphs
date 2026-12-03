import type { ProviderName, ProvidersInfo } from "#/server/api"
import type { RailGraph } from "#/ui/lib/graph-rail"
import type { Metric } from "#/ui/lib/metrics"

import { SourceLogo } from "#/ui/components/source-logo"
import { metricPresentation } from "#/ui/lib/metrics"

export function GraphRail({
  graphs,
  active,
  y,
  ySource,
  info,
  onSelect,
}: {
  graphs: ReadonlyArray<RailGraph>
  active: Metric
  y: Metric
  ySource: ProviderName | null
  info: ProvidersInfo
  onSelect: (x: Metric) => void
}) {
  const yLabel = metricPresentation(y, ySource, info).label

  return (
    <nav
      aria-label="Graphs in this category"
      className="grid shrink-0 content-start gap-2 max-[56rem]:grid-cols-3 min-[56rem]:w-40 min-[56rem]:pt-10"
    >
      {graphs.map(({ x, xSource, plot }) => {
        const label = metricPresentation(x, xSource, info).label
        const otherSource = xSource != null && xSource !== ySource ? xSource : null

        return (
          <button
            key={x}
            type="button"
            aria-pressed={x === active}
            aria-label={`${yLabel} vs ${label}${otherSource ? `, ${info.displayNames[otherSource]}` : ""}`}
            onClick={() => onSelect(x)}
            className="border-border text-muted-foreground hover:border-foreground/40 hover:text-foreground focus-visible:ring-ring/50 aria-pressed:border-foreground aria-pressed:text-foreground rounded-md border p-2 text-left text-xs font-medium outline-none focus-visible:ring-3"
          >
            <span className="flex items-center gap-1.5">
              <span className="truncate">{label}</span>
              {otherSource ? <SourceLogo source={otherSource} className="size-3 shrink-0" /> : null}
            </span>
            <span
              aria-hidden
              className="border-border relative mt-1.5 block h-10 border-b border-l"
            >
              {plot.points.map((point) => (
                <span
                  key={point.id}
                  className="absolute size-1.5 -translate-1/2 rounded-full"
                  style={{
                    left: `${6 + point.unit.x * 88}%`,
                    top: `${12 + (1 - point.unit.y) * 76}%`,
                    backgroundColor: point.color,
                  }}
                />
              ))}
            </span>
          </button>
        )
      })}
    </nav>
  )
}
