import { RiArrowRightUpLine, RiInformationLine, RiLineChartLine } from "@remixicon/react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useState } from "react"

import type { ProviderName, ProvidersInfo, UsageSourceInfo } from "#/server/api"
import type { Metric } from "#/ui/lib/metrics"

import { SourceLogo } from "#/ui/components/source-logo"
import { Button, buttonVariants } from "#/ui/components/ui/button"
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "#/ui/components/ui/dialog"
import { Tooltip, TooltipContent, TooltipTrigger } from "#/ui/components/ui/tooltip"
import { CATEGORY_GRAPHS, graphSources } from "#/ui/lib/category-graphs"
import { FOOTER_LINK_CLASS, FOOTER_LINK_LABEL_CLASS } from "#/ui/lib/layout-styles"
import { METRIC_CONFIG } from "#/ui/lib/metrics"
import { useProvidersInfo } from "#/ui/lib/use-providers-info"
import { usageQuery } from "#/ui/lib/usage"
import { cn } from "#/ui/lib/utils"

type SourceCategory = ProvidersInfo["sources"][ProviderName]["category"]

/** The dialog's sections, each with the graphs its benchmarks can draw, as [y, x]. */
const SECTIONS: ReadonlyArray<{
  key: SourceCategory
  title: string
  graphs: ReadonlyArray<readonly [Metric, Metric]>
}> = [
  {
    key: "coding",
    title: "Coding",
    graphs: [
      ["score", "cost"],
      ["score", "duration"],
    ],
  },
  {
    key: "image",
    title: "Image generation",
    graphs: [
      ["score", "cost"],
      ["score", "duration"],
    ],
  },
  {
    key: "video",
    title: "Video generation",
    graphs: [
      ["score", "cost"],
      ["score", "duration"],
    ],
  },
  {
    key: "text-to-speech",
    title: "Text to speech",
    graphs: [
      ["score", "duration"],
      ["score", "votes"],
    ],
  },
  {
    key: "speech-to-speech",
    title: "Speech to speech",
    graphs: [["score", "dynamics"]],
  },
  {
    key: "speech-to-text",
    title: "Speech to text",
    graphs: [["score", "cost"]],
  },
  {
    key: "agents",
    title: "Agents and automation",
    graphs: [
      ["score", "cost"],
      ["score", "duration"],
    ],
  },
  { key: "reasoning", title: "Reasoning", graphs: [["score", "cost"]] },
  {
    key: "preference",
    title: "Human preference",
    graphs: [["score", "votes"]],
  },
  {
    key: "market",
    title: "Prices, speed and specs",
    graphs: [
      ["score", "price"],
      ["speed", "price"],
    ],
  },
]

/** A section's place is its chip's, so the dialog lists subjects in the order the row does. */
const chipOrder = (key: SourceCategory) =>
  CATEGORY_GRAPHS.findIndex((graph) => graph.category === key)

const CATEGORIES = SECTIONS.toSorted((a, b) => chipOrder(a.key) - chipOrder(b.key))

/**
 * A graph the group can draw, read from its benchmarks as the category chips read theirs. A
 * pair none of them publishes is left out rather than linking to an empty chart.
 */
function groupGraph(
  [y, x]: readonly [Metric, Metric],
  members: ReadonlyArray<ProviderName>,
  info: ProvidersInfo,
) {
  const search = graphSources(y, x, members, info)
  if (search == null) return null

  return { label: `${METRIC_CONFIG[y].label} × ${METRIC_CONFIG[x].label}`, search }
}

function LeaderboardLink({ href, name }: { href: string; name: string }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open the ${name} leaderboard (opens in a new tab)`}
            className={cn(
              buttonVariants({ variant: "ghost", size: "icon-sm" }),
              "text-muted-foreground hover:text-foreground -my-0.5 -me-1",
            )}
          />
        }
      >
        <RiArrowRightUpLine aria-hidden="true" className="size-3.5" />
      </TooltipTrigger>
      <TooltipContent>Open leaderboard</TooltipContent>
    </Tooltip>
  )
}

function SourceEntry({ source }: { source: ProviderName }) {
  const info = useProvidersInfo()
  const name = info.displayNames[source]
  const { href, publisher, summary } = info.sources[source]

  return (
    <li className="flex items-start gap-3">
      {/* Centred on the name's line, which sets the row's first baseline. */}
      <SourceLogo source={source} className="mt-0.5 size-4" />
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <p className="text-foreground text-field font-medium">{name}</p>
          {/* Its own control rather than an underlined name, so the list reads as credits and
              the way out to each leaderboard is one consistent mark at the row's end. */}
          <LeaderboardLink href={href} name={name} />
        </div>
        {/* METR by METR says nothing; the credit line only appears when it adds a name. */}
        {name.startsWith(publisher) ? null : (
          <p className="text-muted-foreground text-control">by {publisher}</p>
        )}
        <p className="text-control/relaxed mt-1">{summary}</p>
      </div>
    </li>
  )
}

const USAGE_KIND_LABEL: Record<UsageSourceInfo["kind"], string> = {
  api: "API usage",
  mentions: "Mentions",
}

function UsageEntry({ source }: { source: UsageSourceInfo }) {
  return (
    <li className="flex items-start gap-3">
      <SourceLogo source={source.name} className="mt-0.5 size-4" />
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <p className="text-foreground text-field font-medium">{source.displayName}</p>
          <LeaderboardLink href={source.href} name={source.displayName} />
        </div>
        <p className="text-muted-foreground text-control">{USAGE_KIND_LABEL[source.kind]}</p>
        {source.attribution == null ? null : (
          <p className="text-control/relaxed mt-1">{source.attribution}</p>
        )}
      </div>
    </li>
  )
}

/** The usage board's sources, with the credit line each asks for. */
function UsageSection({ onNavigate }: { onNavigate: () => void }) {
  const { data: view } = useQuery(usageQuery)
  if (view == null || view.sources.length === 0) return null

  return (
    <section
      aria-labelledby="sources-usage"
      className="border-border/60 grid gap-x-8 gap-y-4 border-b py-5 last:border-b-0 md:grid-cols-[11rem_1fr]"
    >
      <div>
        <h3 id="sources-usage" className="text-field font-semibold">
          Usage
        </h3>
        <ul className="mt-1.5 grid gap-0.5">
          <li>
            <Link
              to="/usage"
              onClick={onNavigate}
              className="text-muted-foreground hover:text-primary text-control -mx-1 inline-flex items-start gap-1.5 rounded-sm px-1 py-0.5 transition-colors hover:underline"
            >
              <RiLineChartLine aria-hidden="true" className="mt-px size-3.5 shrink-0" />
              Usage board
            </Link>
          </li>
        </ul>
      </div>
      <ul className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
        {view.sources.map((source) => (
          <UsageEntry key={source.name} source={source} />
        ))}
      </ul>
    </section>
  )
}

/**
 * Credits every benchmark the chart can draw from, grouped by what it measures. The site
 * only plots other people's results, so this is where the people who ran them are named.
 */
export default function SourcesDialog() {
  const info = useProvidersInfo()
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- response keys are provider names
  const sources = Object.keys(info.displayNames) as Array<ProviderName>
  // Controlled so a graph link can close the dialog as it opens that graph.
  const [open, setOpen] = useState(false)

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className={cn(
              FOOTER_LINK_CLASS,
              "aria-expanded:bg-foreground/12 aria-expanded:text-foreground",
            )}
          >
            <RiInformationLine aria-hidden="true" />
            <span className={FOOTER_LINK_LABEL_CLASS}>Sources</span>
          </Button>
        }
      />
      {/* Headerless: the groups say what the dialog is, so the title is only for assistive
          tech, and the close sits in the corner above the first group. The body scrolls
          inside the dialog, never the page behind. */}
      <DialogContent
        showCornerCloseButton
        className="flex max-h-[min(52rem,calc(100dvh-2rem))] flex-col gap-0 p-0 sm:max-w-4xl"
      >
        <DialogTitle className="sr-only">Benchmark sources</DialogTitle>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pt-4">
          {CATEGORIES.map((category) => {
            const members = sources.filter(
              (source) => info.sources[source].category === category.key,
            )
            if (members.length === 0) return null
            const graphs = category.graphs.flatMap((pair) => groupGraph(pair, members, info) ?? [])

            return (
              // The heading sits in a margin beside its benchmarks, like a ruled pad's, so a
              // one-benchmark group takes one row instead of a block of its own.
              <section
                key={category.key}
                aria-labelledby={`sources-${category.key}`}
                className="border-border/60 grid gap-x-8 gap-y-4 border-b py-5 last:border-b-0 md:grid-cols-[11rem_1fr]"
              >
                <div>
                  <h3 id={`sources-${category.key}`} className="text-field font-semibold">
                    {category.title}
                  </h3>
                  <ul className="mt-1.5 grid gap-0.5">
                    {graphs.map((graph) => (
                      <li key={graph.label}>
                        <Link
                          to="/"
                          search={(previous) => ({
                            ...previous,
                            ...graph.search,
                            z: undefined,
                          })}
                          state={{ graphShortcut: true }}
                          onClick={() => setOpen(false)}
                          className="text-muted-foreground hover:text-primary text-control -mx-1 inline-flex items-start gap-1.5 rounded-sm px-1 py-0.5 transition-colors hover:underline"
                        >
                          <RiLineChartLine aria-hidden="true" className="mt-px size-3.5 shrink-0" />
                          {graph.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
                <ul className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
                  {members.map((source) => (
                    <SourceEntry key={source} source={source} />
                  ))}
                </ul>
              </section>
            )
          })}
          <UsageSection onNavigate={() => setOpen(false)} />
        </div>
      </DialogContent>
    </Dialog>
  )
}
