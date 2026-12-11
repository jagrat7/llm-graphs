import { RiChat3Line, RiCodeSSlashLine, RiStackLine } from "@remixicon/react"
import { useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { Fragment, useState } from "react"
import { z } from "zod"

import type { RankedRow, UsageModel, UsageSourceInfo, UsageSourceName } from "#/server/api"
import type { PickableModel } from "#/ui/lib/model-view"

import { CategoryTabs } from "#/ui/components/category-tabs"
import { DataState } from "#/ui/components/data-state"
import { ModelPicker } from "#/ui/components/model-picker"
import { PageShell } from "#/ui/components/page-shell"
import { SourceLogo } from "#/ui/components/source-logo"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/ui/components/ui/select"
import { Separator } from "#/ui/components/ui/separator"
import { ToggleGroup, ToggleGroupItem } from "#/ui/components/ui/toggle-group"
import { UsageBoard, type RowLook } from "#/ui/components/usage-board"
import { APP_NAME } from "#/ui/lib/app-meta"
import { CATEGORY_GRAPHS, type CategoryKey } from "#/ui/lib/category-graphs"
import { logoDataUrl, vendorColor, vendorLabel } from "#/ui/lib/model-view"
import { useMarkRouteHydrated } from "#/ui/lib/route-hydration"
import {
  categoriesWithout,
  chooseBoard,
  isUsageMeasure,
  usageQuery,
  type UsageMeasure,
  type ViaOption,
} from "#/ui/lib/usage"

const CATEGORY_KEYS: ReadonlyArray<CategoryKey> = CATEGORY_GRAPHS.map((graph) => graph.key)

function isCategory(value: unknown): value is CategoryKey {
  return CATEGORY_KEYS.some((key) => key === value)
}

const usageSearchSchema = z.object({
  category: z.catch(z.optional(z.custom<CategoryKey>(isCategory)), undefined),
  measure: z.catch(z.optional(z.custom<UsageMeasure>(isUsageMeasure)), undefined),
  via: z.catch(z.optional(z.string()), undefined),
  models: z.catch(
    z.pipe(
      z.transform((value: unknown) => (typeof value === "string" ? [value] : value)),
      z.optional(z.array(z.string())),
    ),
    undefined,
  ),
})

export const Route = createFileRoute("/usage")({
  validateSearch: (search) => usageSearchSchema.parse(search),
  loader: async ({ context }) => {
    await context.queryClient.ensureQueryData(usageQuery)
  },
  head: () => ({ meta: [{ title: `Usage — ${APP_NAME}` }] }),
  component: UsagePage,
})

const MEASURES = [
  { measure: "api", label: "API usage", Icon: RiCodeSSlashLine },
  { measure: "mentions", label: "Mentions", Icon: RiChat3Line },
] as const

/** A segment of the switch: muted at rest, and the pick raised on the card colour. */
const MEASURE_ITEM_CLASS =
  "h-control-lg text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:ring-border/70 gap-1.5 px-3 hover:bg-transparent aria-pressed:shadow-xs aria-pressed:ring-1 max-sm:flex-1 [&_svg]:size-3.5!"

function pickable(model: UsageModel): PickableModel {
  return {
    model: model.id,
    displayName: model.name,
    vendor: model.vendor,
    releaseDate: null,
    chartColor: vendorColor(model),
    logoUrl: logoDataUrl(model.logo ?? undefined),
  }
}

/** Words a reader types match a name whatever its dashes and spacing. */
function searchable(text: string) {
  return text
    .toLowerCase()
    .replaceAll(/[-_\s]+/g, " ")
    .trim()
}

function UsagePage() {
  useMarkRouteHydrated()
  const { data: view } = useSuspenseQuery(usageQuery)
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const [query, setQuery] = useState("")
  const choice = chooseBoard(view, search)
  const board = choice.board
  const models = new Map((view?.models ?? []).map((model) => [model.id, model]))
  const sources = new Map((view?.sources ?? []).map((source) => [source.name, source]))
  const picked = search.models ?? []

  function update(next: Partial<typeof search>) {
    void navigate({
      search: (previous) => ({ ...previous, ...next }),
      replace: true,
      resetScroll: false,
    })
  }

  // The board's own models, plus any picked elsewhere, so a pick can still be seen and dropped.
  const offered = [...new Set([...(board?.rows ?? []).map((row) => row.model), ...picked])].flatMap(
    (id) => {
      const model = models.get(id)
      return model ? [pickable(model)] : []
    },
  )
  const words = searchable(query)
  const rows = (board?.rows ?? []).filter(
    (row) =>
      (picked.length === 0 || picked.includes(row.model)) &&
      (words === "" || searchable(`${row.name} ${row.version ?? ""}`).includes(words)),
  )
  const looks = (row: RankedRow): RowLook => {
    const model = models.get(row.model)
    return {
      color: vendorColor(model ?? { hue: null }),
      logoUrl: logoDataUrl(model?.logo ?? undefined),
      vendorLabel: model?.vendor == null ? null : vendorLabel(model.vendor),
    }
  }
  const mentionsSource = view?.sources.find((source) => source.kind === "mentions")

  return (
    <PageShell className="flex flex-col pt-5 pb-12 max-sm:pt-3">
      <h1 className="sr-only">Usage</h1>
      {/* The controls set the block's width and the chips take it, paging past it, as on the
          Graphs page. A phone stacks the controls at full width. */}
      <div className="mx-auto mb-6 w-full max-w-full max-sm:mb-4 sm:w-fit">
        <CategoryTabs
          target="usage"
          active={choice.category}
          unavailable={categoriesWithout(view, CATEGORY_KEYS)}
          className="sm:w-0 sm:min-w-full"
        />
        <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2.5 max-sm:flex-col max-sm:items-stretch">
          <ToggleGroup
            aria-label="Measure"
            spacing={0.5}
            value={[choice.measure]}
            onValueChange={(values) => {
              const next = values[0]
              if (isUsageMeasure(next)) update({ measure: next === "api" ? undefined : next })
            }}
            className="bg-foreground/6 rounded-md p-0.5 max-sm:w-full"
          >
            {MEASURES.map(({ measure, label, Icon }) => {
              const off = measure === "mentions" && choice.mentions == null
              return (
                <ToggleGroupItem
                  key={measure}
                  value={measure}
                  disabled={off}
                  title={
                    off
                      ? choice.category == null
                        ? "No mentions right now"
                        : "Mentions aren't split by category"
                      : undefined
                  }
                  className={MEASURE_ITEM_CLASS}
                >
                  <Icon aria-hidden="true" />
                  {label}
                </ToggleGroupItem>
              )
            })}
          </ToggleGroup>
          {choice.measure === "mentions" ? (
            <p className="text-muted-foreground text-control flex items-center gap-1.5">
              <span aria-hidden="true">via</span>
              <span className="min-h-control-lg text-foreground flex items-center px-2">
                {mentionsSource?.displayName}
              </span>
            </p>
          ) : (
            <ViaSelect
              options={choice.options}
              value={choice.via}
              sources={sources}
              onChange={(via) => update({ via: via === "all" ? undefined : via })}
            />
          )}
          <Separator orientation="vertical" className="h-7 self-center max-lg:hidden" />
          <ModelPicker
            models={offered}
            selected={picked}
            onChange={(next) => update({ models: next.length > 0 ? next : undefined })}
            onQueryChange={setQuery}
            shortcut
            emptyMeansAll
            placeholder="Search models"
            className="w-75 max-sm:w-full"
          />
        </div>
      </div>
      {view == null ? (
        <DataState className="min-h-80" title="Usage isn't loading right now." />
      ) : board == null ? (
        <DataState className="min-h-80" title="No usage data yet." />
      ) : (
        <div className="mx-auto w-full max-w-248">
          <UsageBoard
            key={`${board.source}:${board.kind}:${board.category ?? ""}`}
            board={board}
            rows={rows}
            looks={looks}
            sources={view.sources}
            empty={
              words === ""
                ? "None of the picked models are on this board."
                : `No model matches “${query.trim()}”.`
            }
          />
          <Credit sources={board.sources.flatMap((name) => sources.get(name) ?? [])} />
        </div>
      )}
    </PageShell>
  )
}

function ViaMark({ via }: { via: UsageSourceName | "all" }) {
  return via === "all" ? (
    <RiStackLine aria-hidden="true" className="size-3.5" />
  ) : (
    <SourceLogo source={via} className="size-3.5" />
  )
}

/** "via" and the source the board comes from, as the Graphs page's axes read. */
function ViaSelect({
  options,
  value,
  sources,
  onChange,
}: {
  options: ReadonlyArray<ViaOption>
  value: UsageSourceName | "all" | null
  sources: ReadonlyMap<UsageSourceName, UsageSourceInfo>
  onChange: (via: UsageSourceName | "all") => void
}) {
  const label = (via: UsageSourceName | "all") =>
    via === "all" ? "All" : (sources.get(via)?.displayName ?? via)
  return (
    <p className="text-muted-foreground text-control flex items-center gap-1.5 max-sm:-ms-0">
      <span aria-hidden="true">via</span>
      <Select
        value={value}
        onValueChange={(next) => {
          const option = options.find((each) => each.via === next)
          if (option?.board) onChange(option.via)
        }}
      >
        {/* Bare until hovered, as the Graphs page's source picker is. */}
        <SelectTrigger
          size="lg"
          aria-label="Usage source"
          className="text-foreground hover:border-input hover:bg-muted! min-w-0 gap-1.5 border-transparent bg-transparent! px-2 shadow-none"
        >
          <SelectValue className="min-w-0">
            {(selected: UsageSourceName | "all" | null) =>
              selected == null ? null : (
                <>
                  <ViaMark via={selected} />
                  <span className="truncate">{label(selected)}</span>
                </>
              )
            }
          </SelectValue>
        </SelectTrigger>
        <SelectContent
          alignItemWithTrigger={false}
          align="start"
          className="w-max max-w-(--available-width) min-w-(--anchor-width)"
        >
          {options.map((option) => {
            const note =
              option.board == null
                ? "no data"
                : option.board.unit === "downloads"
                  ? "downloads"
                  : null
            return (
              <SelectItem
                key={option.via}
                value={option.via}
                disabled={option.board == null}
                className="pr-8"
              >
                <ViaMark via={option.via} />
                {label(option.via)}
                {note == null ? null : (
                  <small className="text-muted-foreground text-2xs ms-auto ps-4">{note}</small>
                )}
              </SelectItem>
            )
          })}
        </SelectContent>
      </Select>
    </p>
  )
}

/** Who the numbers come from, in the words a source asks for when it asks. */
function Credit({ sources }: { sources: ReadonlyArray<UsageSourceInfo> }) {
  if (sources.length === 0) return null
  return (
    <p className="text-muted-foreground text-control mt-3 px-2 max-sm:px-1">
      {sources.map((source, index) => (
        <Fragment key={source.name}>
          {index > 0 ? " · " : null}
          {source.attribution ? (
            <a
              href={source.href}
              className="hover:text-foreground underline-offset-4 hover:underline"
            >
              {source.attribution}
            </a>
          ) : (
            <>
              Source:{" "}
              <a
                href={source.href}
                className="hover:text-foreground underline-offset-4 hover:underline"
              >
                {source.displayName}
              </a>
            </>
          )}
        </Fragment>
      ))}
    </p>
  )
}
