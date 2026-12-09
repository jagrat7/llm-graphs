import { RiHistoryLine } from "@remixicon/react"
import { useQuery } from "@tanstack/react-query"
import { useState } from "react"

import { SourceLogo } from "#/ui/components/source-logo"
import { Button } from "#/ui/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "#/ui/components/ui/popover"
import { ageRange, shortAge, sourceAges } from "#/ui/lib/data-age"
import { snapshotIndexQuery } from "#/ui/lib/model-snapshot"
import { useProvidersInfo } from "#/ui/lib/use-providers-info"

/**
 * How old the chart's data is, from its freshest source to its stalest, with each source's own
 * age on hover or tap. It reads the snapshot's index only when a page has already loaded it, so
 * a page without a chart never fetches it for a footer.
 */
export function DataAge() {
  const { data: index } = useQuery({ ...snapshotIndexQuery, enabled: false })
  const info = useProvidersInfo()
  const [now] = useState(Date.now)
  if (!index) return null

  const ages = sourceAges(index.fetchedAt, info.displayNames, now)
  const known = ages.flatMap((source) => (source.ageMs === null ? [] : [source.ageMs]))
  if (known.length === 0) return null

  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        delay={150}
        render={
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Data age by source, ${ageRange(Math.min(...known), Math.max(...known))}`}
            className="text-muted-foreground/85 hover:text-foreground max-sm:h-control-lg gap-1.5 font-normal tabular-nums [&_svg]:size-3.5!"
          />
        }
      >
        <RiHistoryLine aria-hidden="true" />
        {/* The server and the browser can round the age a minute apart. */}
        <span>
          <span className="max-sm:hidden">Updated </span>
          <span suppressHydrationWarning>{ageRange(Math.min(...known), Math.max(...known))}</span>
        </span>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" className="w-auto min-w-56 gap-0 p-1.5">
        <ul className="flex max-h-[min(24rem,60svh)] flex-col overflow-y-auto">
          {ages.map((source) => (
            <li key={source.key} className="min-h-control-sm flex items-center gap-2 px-1.5">
              <SourceLogo source={source.logo} className="size-3" />
              <span className="flex-1 truncate">{source.name}</span>
              <span className="text-muted-foreground tabular-nums">
                {source.ageMs === null ? "—" : shortAge(source.ageMs)}
              </span>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}
