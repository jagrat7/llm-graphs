import { runInBackground } from "../background"
import { sharedSourceCache } from "../cache/cache"
import { USAGE_SOURCES } from "./sources"
import type {
  UsageBoardKey,
  UsageBoards,
  UsageCatalog,
  UsageIndex,
  UsageSource,
  UsageSourceInfo,
  UsageView,
} from "./usage.types"
import { buildView } from "./view"

type Published = { source: UsageSource<unknown>; payload: unknown }

async function readPayloads(sources: ReadonlyArray<UsageSource<unknown>>) {
  const cache = sharedSourceCache()
  const read = await Promise.all(
    sources.map(async (source): Promise<Published | null> => {
      try {
        const cached = await cache.read(source, runInBackground)
        return cached && { source, payload: cached.payload }
      } catch (error) {
        console.warn(`[usage] ${source.name} couldn't be read:`, error)
        return null
      }
    }),
  )

  return read.filter((entry) => entry != null)
}

function publishedBoards(published: ReadonlyArray<Published>): UsageBoards {
  const read = published.flatMap(({ source, payload }) => {
    try {
      const boards = source.boards(payload).map((board) => ({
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
      return [{ info, boards }]
    } catch (error) {
      console.warn(`[usage] ${source.name} couldn't be read:`, error)
      return []
    }
  })

  return {
    sources: read.map((entry) => entry.info),
    boards: read.flatMap((entry) => entry.boards),
  }
}

type ViewRequest = { catalog: UsageCatalog; sources?: ReadonlyArray<UsageSource<unknown>> }

let lastBuild: { from: ReadonlyArray<unknown>; view: UsageView } | undefined

export const UsageService = {
  /**
   * Every board the page can show, ranked and matched to the app's models, with the models for
   * the picker and the credit each source asks for. The catalog and the cached payloads are the
   * same objects until they change, so it is built once per change, not per request.
   */
  async view({ catalog, sources = USAGE_SOURCES }: ViewRequest): Promise<UsageView> {
    const published = await readPayloads(sources)
    const from = [
      catalog.entries,
      catalog.logos,
      ...published.flatMap(({ source, payload }) => [source, payload]),
    ]
    if (
      lastBuild?.from.length === from.length &&
      lastBuild.from.every((part, at) => part === from[at])
    ) {
      return lastBuild.view
    }

    const view = buildView(publishedBoards(published), catalog)
    lastBuild = { from, view }
    return view
  },

  /** The view with its boards only named. */
  async index(request: ViewRequest): Promise<UsageIndex> {
    const view = await UsageService.view(request)
    return {
      ...view,
      boards: view.boards.map(({ source, kind, category }) => ({ source, kind, category })),
    }
  },

  /** One board with its rows, or null once nothing publishes it. */
  async board({ key, ...request }: ViewRequest & { key: UsageBoardKey }) {
    const { boards } = await UsageService.view(request)
    return (
      boards.find(
        (board) =>
          board.source === key.source && board.kind === key.kind && board.category === key.category,
      ) ?? null
    )
  },
}

export type {
  RankedBoard,
  RankedRow,
  UsageBoard,
  UsageBoardKey,
  UsageBoards,
  UsageCatalog,
  UsageCategory,
  UsageChange,
  UsageIndex,
  UsageKind,
  UsageModel,
  UsageRow,
  UsageSource,
  UsageSourceInfo,
  UsageSourceName,
  UsageUnit,
  UsageView,
} from "./usage.types"
