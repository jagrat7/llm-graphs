import { CHANGE_RECORDS, KEEP_PER_MODEL } from "#/packages/contracts"

import { bumpRevision } from "../db/revisions"
import { unlistedModels } from "../db/schema"
import { entryMatcher, nameId } from "../model-aggregator/match-key"
import { readUnlistedRows, requireCopied, selectUnlisted } from "./store"
import { refreshView } from "./view"
import type { UnlistedModel, XPostsPayload } from "./x-posts"

type Entry = { id: string; name: string }

/**
 * Which unlisted models a snapshot entry now stands for, by the aggregator's match keys on name
 * and id. Those file under the entry from now on; the rest stay open, still waiting for a board.
 */
export function settleUnlisted<Model extends UnlistedModel>(
  entries: ReadonlyArray<Entry>,
  unlisted: ReadonlyArray<Model>,
) {
  const match = entryMatcher(entries)
  const aliases = new Map<string, string>()
  const open: Array<Model> = []
  for (const model of unlisted) {
    const entry = match(model)
    if (entry) aliases.set(model.id, entry.id)
    else open.push(model)
  }
  return { open, aliases, resolve: (id: string) => aliases.get(id) ?? id }
}

/** What ranks a post: points on Hacker News, likes elsewhere. */
type Scored = { id: string } & (
  | { source: "hn"; points: number }
  | { source: "x" | "bluesky"; likes: number }
)

const scoreOf = (post: Scored) => (post.source === "hn" ? post.points : post.likes)

/**
 * The groups with each settled model's posts under its entry. A group that lands on one the
 * entry already has joins it, most liked first and capped as the page caps a model.
 */
export function fileUnderEntries(
  payload: { groups: XPostsPayload["groups"]; posts: ReadonlyArray<Scored> },
  resolve: (id: string) => string,
  names: ReadonlyMap<string, string>,
): XPostsPayload["groups"] {
  const scores = new Map(payload.posts.map((post) => [post.id, scoreOf(post)]))
  const groups = new Map<string, XPostsPayload["groups"][number] & { joined: boolean }>()
  for (const group of payload.groups) {
    const models = group.models.map(resolve)
    const moved = models.some((id, index) => id !== group.models[index])
    const label = moved && models.length === 1 ? (names.get(models[0]) ?? group.label) : group.label
    const key = `${group.category}:${models.join(" ")}`
    const held = groups.get(key)
    if (!held) {
      groups.set(key, { ...group, label, models, joined: false })
      continue
    }
    held.posts = [...new Set([...held.posts, ...group.posts])]
    held.joined = true
    if (!moved) held.label = group.label
  }
  return [...groups.values()].map(({ joined, ...group }) =>
    joined
      ? {
          ...group,
          posts: group.posts
            .toSorted((left, right) => (scores.get(right) ?? 0) - (scores.get(left) ?? 0))
            .slice(0, KEEP_PER_MODEL),
        }
      : group,
  )
}

export type NewUnlistedModel = Omit<UnlistedModel, "id">

/**
 * Registers a model no board lists yet under the id the aggregator would give its name, or
 * updates the one registered under the same match key. Turned down when an entry stands for it.
 */
export async function addUnlisted(model: NewUnlistedModel, entries: ReadonlyArray<Entry>) {
  const name = model.name.trim()
  const spelled = nameId(name)
  if (!spelled) throw new Error(`"${model.name}" has no letters or digits to make an id from`)
  const listed = entryMatcher(entries)({ id: spelled, name })
  if (listed) {
    throw new Error(`A board already lists "${name}" as ${listed.id}; use that id for its posts`)
  }
  const connection = await requireCopied()
  const { db } = connection
  // "MuseVideo 2" after "Muse Video 2" is the same model, so it keeps the id it was given.
  const registered = entryMatcher(readUnlistedRows(await selectUnlisted(db)))
  const row = { ...model, id: registered({ id: spelled, name })?.id ?? spelled, name }
  await connection.atomic([
    db
      .insert(unlistedModels)
      .values(row)
      .onConflictDoUpdate({
        target: unlistedModels.id,
        set: { name, vendor: row.vendor, makes: row.makes, releaseDate: row.releaseDate },
      }),
    bumpRevision(db, CHANGE_RECORDS.examples),
  ])
  await refreshView(connection)
  return row
}
