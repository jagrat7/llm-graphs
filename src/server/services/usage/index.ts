import { runInBackground } from "../background"
import { sharedSourceCache } from "../cache/cache"
import { USAGE_SOURCES } from "./sources"
import type { UsageBoards, UsageCatalog, UsageSource, UsageSourceInfo } from "./usage.types"
import { buildView } from "./view"

/** Each source's boards from its cached payload; a source with no copy yet is left out. */
async function publishedBoards(sources: ReadonlyArray<UsageSource<unknown>>): Promise<UsageBoards> {
  const cache = sharedSourceCache()
  const read = await Promise.all(
    sources.map(async (source) => {
      try {
        const cached = await cache.read(source, runInBackground)
        if (!cached) return null
        const boards = source.boards(cached.payload).map((board) => ({
          ...board,
          source: source.name,
          kind: source.kind,
        }))
        const asOf = boards
          .map((board) => board.asOf)
          .toSorted()
          .at(-1)
        const info: UsageSourceInfo = {
          name: source.name,
          displayName: source.displayName,
          href: source.href,
          kind: source.kind,
          attribution: asOf == null ? null : (source.attribution?.(asOf) ?? null),
        }
        return { info, boards }
      } catch (error) {
        console.warn(`[usage] ${source.name} couldn't be read:`, error)
        return null
      }
    }),
  )

  return {
    sources: read.flatMap((entry) => (entry ? [entry.info] : [])),
    boards: read.flatMap((entry) => entry?.boards ?? []),
  }
}

export const UsageService = {
  /**
   * Every board the page can show, ranked and matched to the app's models, with the models for
   * the picker and the credit each source asks for.
   */
  async view({
    catalog,
    sources = USAGE_SOURCES,
  }: {
    catalog: UsageCatalog
    sources?: ReadonlyArray<UsageSource<unknown>>
  }) {
    return buildView(await publishedBoards(sources), catalog)
  },
}

export type {
  RankedBoard,
  RankedRow,
  UsageBoard,
  UsageBoards,
  UsageCatalog,
  UsageCategory,
  UsageChange,
  UsageKind,
  UsageModel,
  UsageRow,
  UsageSource,
  UsageSourceInfo,
  UsageSourceName,
  UsageUnit,
  UsageView,
} from "./usage.types"
