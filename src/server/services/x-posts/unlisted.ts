import { CHANGE_RECORDS } from "#/packages/contracts"

import { bumpRevision } from "../db/revisions"
import { unlistedModels } from "../db/schema"
import { entryMatcher, nameId } from "../model-aggregator/match-key"
import { linkAuthor } from "./discovery"
import { hnKey } from "./hn-posts"
import { shownPosts } from "./shown"
import { readUnlistedRows, requireCopied, selectUnlisted } from "./store"
import { refreshView } from "./view"
import type { UnlistedModel, XPostsPayload } from "./x-posts"

type Entry = { id: string; name: string }

/**
 * Which unlisted models a snapshot entry now stands for, by the aggregator's match keys on name
 * and id. Those file under the entry from now on; the rest stay open, still waiting for a board.
 * As the aggregator pairs dates, an undated entry takes a dated build only when no other build
 * with another date claims it too: then each build stays open under its own id.
 */
export function settleUnlisted<Model extends UnlistedModel>(
  entries: ReadonlyArray<Entry>,
  unlisted: ReadonlyArray<Model>,
) {
  const exact = entryMatcher(entries, { distinctDates: true, undated: false })
  const loose = entryMatcher(entries, { distinctDates: true })
  const aliases = new Map<string, string>()
  const byDate = new Map<string, Array<Model>>()
  for (const model of unlisted) {
    const entry = exact(model)
    if (entry) {
      aliases.set(model.id, entry.id)
      continue
    }
    const undated = loose(model)
    if (undated) byDate.set(undated.id, [...(byDate.get(undated.id) ?? []), model])
  }
  for (const [entry, builds] of byDate) {
    if (builds.length === 1) aliases.set(builds[0].id, entry)
  }
  const open = unlisted.filter((model) => !aliases.has(model.id))
  return { open, aliases, resolve: (id: string) => aliases.get(id) ?? id }
}

/** What a page post says about its author and standing, for the page's caps. */
type Ranked = { id: string; url: string } & (
  | { source: "hn"; author: string; points: number }
  | { source: "x" | "bluesky"; likes: number }
)

/**
 * The groups with each settled model's posts under its entry. A group that lands on one the
 * entry already has joins it, and the page's caps apply to the joined group as to any other.
 */
export function fileUnderEntries(
  payload: { groups: XPostsPayload["groups"]; posts: ReadonlyArray<Ranked> },
  resolve: (id: string) => string,
  names: ReadonlyMap<string, string>,
): XPostsPayload["groups"] {
  const posts = new Map(payload.posts.map((post) => [post.id, post]))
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
  return [...groups.values()].map(({ joined, ...group }) => {
    if (!joined) return group
    // Each part was capped on its own, so the joined group is capped again, by the same rules.
    const candidates = group.posts.flatMap((id) => {
      const post = posts.get(id)
      if (!post) return []
      const hn = post.source === "hn"
      return [
        {
          id,
          source: post.source,
          authorKey: hn ? hnKey(post.author.toLowerCase()) : linkAuthor(post.url),
          authorHandle: null,
          model: group.models.join(" "),
          category: group.category,
          score: hn ? post.points : post.likes,
        },
      ]
    })
    const shown = shownPosts(candidates, { posts: [], authors: [] })
    return { ...group, posts: shown.map((post) => post.id) }
  })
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
  const listed = entryMatcher(entries, { distinctDates: true })({ id: spelled, name })
  if (listed) {
    throw new Error(`A board already lists "${name}" as ${listed.id}; use that id for its posts`)
  }
  const connection = await requireCopied()
  const { db } = connection
  // "MuseVideo 2" after "Muse Video 2" is the same model, so it keeps the id it was given; a
  // build with another date is another model.
  const registered = entryMatcher(readUnlistedRows(await selectUnlisted(db)), {
    distinctDates: true,
  })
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
