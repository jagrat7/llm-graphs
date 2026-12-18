import { CHANGE_RECORDS } from "#/packages/contracts"

import { bumpRevision } from "../db/revisions"
import { unlistedModels } from "../db/schema"
import { entryMatcher, nameId, snapshotDate } from "../model-aggregator/match-key"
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
 * As the aggregator pairs dates, an undated entry takes dated builds only when they all share one
 * date: builds with different dates each stay open under their own id.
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
    const dates = new Set(builds.map((build) => snapshotDate(build.name) ?? snapshotDate(build.id)))
    if (dates.size === 1) for (const build of builds) aliases.set(build.id, entry)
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
 * A group moved to an entry, or filed under a registered model in `registered`, takes the name
 * in `names`: a taken-over build's posts are saved under the board's name.
 */
export function fileUnderEntries(
  payload: { groups: XPostsPayload["groups"]; posts: ReadonlyArray<Ranked> },
  resolve: (id: string) => string,
  names: ReadonlyMap<string, string>,
  registered: ReadonlySet<string> = new Set(),
): XPostsPayload["groups"] {
  const posts = new Map(payload.posts.map((post) => [post.id, post]))
  const groups = new Map<string, XPostsPayload["groups"][number] & { joined: boolean }>()
  for (const group of payload.groups) {
    const models = group.models.map(resolve)
    const moved = models.some((id, index) => id !== group.models[index])
    const renamed = moved || registered.has(models[0])
    const label =
      renamed && models.length === 1 ? (names.get(models[0]) ?? group.label) : group.label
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
 * updates the one registered under the same match key. Turned down when an entry would take it
 * over, as `settleUnlisted` decides with every other registration.
 */
export async function addUnlisted(model: NewUnlistedModel, entries: ReadonlyArray<Entry>) {
  const name = model.name.trim()
  const spelled = nameId(name)
  if (!spelled) throw new Error(`"${model.name}" has no letters or digits to make an id from`)
  const connection = await requireCopied()
  const { db } = connection
  const existing = readUnlistedRows(await selectUnlisted(db))
  // "MuseVideo 2" after "Muse Video 2" is the same model, so it keeps the id it was given; a
  // build with another date is another model.
  const registered = entryMatcher(existing, { distinctDates: true })({ id: spelled, name })
  const row = { ...model, id: registered?.id ?? spelled, name }
  const others = existing.filter((each) => each.id !== row.id)
  const listed = settleUnlisted(entries, [...others, row]).aliases.get(row.id)
  if (listed) {
    throw new Error(`A board already lists "${name}" as ${listed}; use that id for its posts`)
  }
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
