import { firstWord, normalizeId } from "../model-aggregator/match-key"
import { changeOf, combineBoards, ranked } from "./boards"
import { catalogMatcher, nameId, nameKey, splitVersion } from "./match"
import type {
  RankedBoard,
  UsageBoard,
  UsageBoards,
  UsageCatalog,
  UsageModel,
  UsageRow,
  UsageSourceName,
  UsageView,
} from "./usage.types"

/** The snapshot is the same object until it changes, so its index is built once per change. */
const matchers = new WeakMap<UsageCatalog["entries"], ReturnType<typeof catalogMatcher>>()

function matcherFor(catalog: UsageCatalog) {
  const held = matchers.get(catalog.entries)
  if (held) return held
  const made = catalogMatcher(catalog)
  matchers.set(catalog.entries, made)
  return made
}

/** How the page names and draws one row's model. */
type Identity = { model: UsageModel; name: string; version: string | null; matched: boolean }

/** A board that can join the combined one: every API model's daily token share. */
function combinable(board: UsageBoard): board is UsageBoard & { source: UsageSourceName } {
  return (
    board.source !== "all" &&
    board.kind === "api" &&
    board.unit === "tokenShare" &&
    board.category == null &&
    board.cadence === "day"
  )
}

/** Each vendor's colour and logo, and the vendor each model family's first word belongs to. */
function vendorTable(catalog: UsageCatalog) {
  const styles = new Map<string, { hue: number | null; shade?: number }>()
  const families = new Map<string, string | null>()
  for (const entry of catalog.entries) {
    if (entry.vendor == null) continue
    if (!styles.has(entry.vendor)) {
      styles.set(entry.vendor, {
        hue: entry.hue,
        ...(entry.shade == null ? {} : { shade: entry.shade }),
      })
    }
    const family = firstWord(entry.id)
    const held = families.get(family)
    families.set(family, held === undefined || held === entry.vendor ? entry.vendor : null)
  }

  return {
    /** The source's maker when the app knows it as a vendor, else the vendor of the name's family. */
    vendorOf(row: Pick<UsageRow, "name" | "maker">) {
      const maker = row.maker == null ? null : normalizeId(row.maker)
      if (maker != null && styles.has(maker)) return maker
      return families.get(firstWord(row.name)) ?? maker
    },
    style(vendor: string | null) {
      return (vendor == null ? null : styles.get(vendor)) ?? { hue: null }
    },
  }
}

/**
 * The page's boards: each source's ranked as published, matched to the app's models, plus the
 * combined board when two or more sources publish every API model's daily token share. A row
 * matched to a model no other row on its board matched takes that model's id and name. Two rows
 * of one board that match one model (two snapshots of it, say) keep their own names, under ids
 * made from them, and only the model's colour.
 */
export function buildView(published: UsageBoards, catalog: UsageCatalog): UsageView {
  const match = matcherFor(catalog)
  const vendors = vendorTable(catalog)
  const models = new Map<string, UsageModel>()

  function identify(board: UsageBoard) {
    const entries = board.rows.map((row) => match(row))
    const claims = new Map<string, number>()
    for (const entry of entries) {
      if (entry) claims.set(entry.id, (claims.get(entry.id) ?? 0) + 1)
    }

    return board.rows.map((row, index): Identity => {
      const entry = entries[index]
      const own = splitVersion(row.name)
      const matched = entry != null && claims.get(entry.id) === 1
      const vendor = entry?.vendor ?? vendors.vendorOf(row)
      const style = entry ? { hue: entry.hue, shade: entry.shade } : vendors.style(vendor)
      const listed = matched ? splitVersion(entry.name) : own
      const name = listed.name
      const version = listed.version ?? own.version
      const model: UsageModel = {
        id: matched ? entry.id : nameId(row.name),
        name: version == null ? name : `${name} ${version}`,
        vendor,
        hue: style.hue,
        ...(style.shade == null ? {} : { shade: style.shade }),
        logo: vendor == null ? null : (catalog.logos[vendor] ?? null),
      }
      if (!models.has(model.id)) models.set(model.id, model)
      return { model, name, version, matched }
    })
  }

  const identities = new Map(published.boards.map((board) => [board, identify(board)]))
  const boards: Array<RankedBoard> = published.boards.map((board) => {
    const shown = identities.get(board)!
    return {
      ...board,
      sources: board.source === "all" ? [] : [board.source],
      rows: ranked(
        board.rows.map((row, index) => ({
          model: shown[index].model.id,
          name: shown[index].name,
          version: shown[index].version,
          sourceId: row.id,
          value: row.value,
          ...(row.series ? { series: row.series } : {}),
          ...(row.tokens ? { tokens: row.tokens } : {}),
          change: changeOf(board, row),
        })),
      ),
    }
  })

  const parts = [
    ...new Map(
      published.boards
        .filter(combinable)
        .toReversed()
        .map((board) => [board.source, board]),
    ).values(),
  ].toReversed()
  const combined = parts.length >= 2 ? combinedBoard(parts, identities) : null

  return {
    boards: combined ? [combined, ...boards] : boards,
    models: [...models.values()],
    sources: published.sources,
  }
}

/**
 * Rows of different sources are one model when they match the same app model, or when their
 * names agree once spelled as match keys.
 */
function combinedBoard(
  parts: ReadonlyArray<UsageBoard & { source: UsageSourceName }>,
  identities: ReadonlyMap<UsageBoard, ReadonlyArray<Identity>>,
): RankedBoard {
  const parent = new Map<string, string>()
  const root = (node: string): string => {
    const up = parent.get(node) ?? node
    return up === node ? node : root(up)
  }
  const nodesOf = (board: UsageBoard, index: number) => {
    const identity = identities.get(board)![index]
    return [
      `name:${nameKey(board.rows[index].name)}`,
      ...(identity.matched ? [`model:${identity.model.id}`] : []),
    ]
  }
  for (const board of parts) {
    board.rows.forEach((_, index) => {
      const [first, ...rest] = nodesOf(board, index).map(root)
      for (const node of rest) if (node !== first) parent.set(node, first)
    })
  }

  const keyOf = new Map<UsageRow, string>()
  const shownAs = new Map<string, Identity>()
  const values = new Map<string, Partial<Record<UsageSourceName, number>>>()
  for (const board of parts) {
    board.rows.forEach((row, index) => {
      const key = root(nodesOf(board, index)[0])
      const identity = identities.get(board)![index]
      keyOf.set(row, key)
      const held = shownAs.get(key)
      if (held == null || (!held.matched && identity.matched)) shownAs.set(key, identity)
      const bySource = values.get(key) ?? {}
      bySource[board.source] = (bySource[board.source] ?? 0) + row.value
      values.set(key, bySource)
    })
  }

  const board = combineBoards(parts, (_, row) => keyOf.get(row)!)
  return {
    ...board,
    source: "all",
    sources: parts.map((part) => part.source),
    rows: ranked(
      board.rows.map((row) => {
        const identity = shownAs.get(row.id)!
        return {
          model: identity.model.id,
          name: identity.name,
          version: identity.version,
          sourceId: null,
          value: row.value,
          ...(row.series ? { series: row.series } : {}),
          change: changeOf(board, row),
          bySource: values.get(row.id) ?? {},
        }
      }),
    ),
  }
}
