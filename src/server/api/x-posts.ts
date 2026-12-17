import { createServerFn, createServerOnlyFn } from "@tanstack/react-start"

import { ProvidersService } from "../services/providers"
import { XPostsService, type DiscoveryModel, type RefreshScope } from "../services/x-posts"
import { bestReadings } from "./example-readings"
import { snapshot } from "./models"

export const examples = createServerFn({ method: "GET" }).handler(async () => {
  const [payload, { entries, logos, variants }] = await Promise.all([
    XPostsService.examples(),
    snapshot(),
  ])
  if (payload == null) return null

  const { unlisted = [], ...shown } = payload
  // A model registered before any board listed it files under the board's entry once there is
  // one, so it never shows twice; until then it shows on its own, with no readings.
  const { open, resolve } = XPostsService.settleUnlisted(entries, unlisted)
  const names = new Map(entries.map((entry) => [entry.id, entry.name]))
  const groups = XPostsService.fileUnderEntries(shown, resolve, names)
  const covered = new Set(groups.flatMap((group) => (group.posts.length > 0 ? group.models : [])))
  const best = bestReadings(variants, covered)
  const models = [
    ...entries.flatMap((entry) =>
      covered.has(entry.id)
        ? [
            {
              id: entry.id,
              name: entry.name,
              vendor: entry.vendor,
              releaseDate: entry.releaseDate,
              hue: entry.hue,
              ...(entry.shade == null ? {} : { shade: entry.shade }),
              logo: entry.vendor == null ? null : (logos[entry.vendor] ?? null),
              best: best.get(entry.id) ?? {},
            },
          ]
        : [],
    ),
    ...open.flatMap((model) =>
      covered.has(model.id)
        ? [
            {
              id: model.id,
              name: model.name,
              vendor: model.vendor,
              releaseDate: model.releaseDate,
              hue: null,
              logo: model.vendor == null ? null : (logos[model.vendor] ?? null),
              // No board has readings for it: that's why it's still open.
              best: best.get(model.id) ?? {},
            },
          ]
        : [],
    ),
  ]

  return { ...shown, groups, models }
})

export type ModelRoster = {
  /** Every benchmarked model, then every registered model no board lists yet. */
  models: Array<DiscoveryModel & { unlisted?: true }>
  /** The id a post filed under a registered model now belongs to: a board's entry once it has one. */
  resolve: (id: string) => string
  /**
   * Who a registered model's posts are screened as once a board took it over: the board's model
   * under the registered id and name, so its posts keep that id should the board let go of it.
   */
  filedAs: (id: string) => DiscoveryModel | null
}

/** Every model posts can be filed under, as discovery and the examples MCP see them. */
export const modelRoster = createServerOnlyFn(async (): Promise<ModelRoster> => {
  const [{ entries, variants }, payload] = await Promise.all([snapshot(), XPostsService.examples()])
  const benchmarked = new Set(
    Object.values(variants).flatMap((rows) => rows.map((row) => row.entryId)),
  )
  // A transcriber or voice agent is scored on its speech board and nowhere else: a multimodal
  // model such as Gemini is scored on language benchmarks too, and its posts aren't transcripts
  // or voice calls.
  const transcribers = new Set<string>()
  const voiceModels = new Set<string>()
  const scoredElsewhere = new Set<string>()
  for (const name of ProvidersService.names) {
    if (name === "modelsDevListing") continue // A price listing, not a benchmark.
    const { category } = ProvidersService.metricSources[name]
    const models =
      category === "speech-to-text"
        ? transcribers
        : category === "speech-to-speech"
          ? voiceModels
          : scoredElsewhere
    for (const row of variants[name]) models.add(row.entryId)
  }
  const only = (ids: Set<string>, makes: "speech-to-text" | "speech-to-speech") =>
    [...ids].filter((id) => !scoredElsewhere.has(id)).map((id) => [id, makes] as const)
  // A model on several arenas is filed under image first, then video, then text to speech, then
  // speech to speech, then speech to text.
  const makes = new Map<string, DiscoveryModel["makes"]>([
    ...only(transcribers, "speech-to-text"),
    ...only(voiceModels, "speech-to-speech"),
    ...[...variants.designArenaTts, ...variants.artificialAnalysisTts].map(
      (row) => [row.entryId, "text-to-speech"] as const,
    ),
    ...[
      ...variants.designArenaVideo,
      ...variants.artificialAnalysisVideo,
      ...variants.higgsfieldArenaVideo,
    ].map((row) => [row.entryId, "video"] as const),
    ...[
      ...variants.designArena,
      ...variants.artificialAnalysisImage,
      ...variants.higgsfieldArenaImage,
      ...variants.budgetPixelArena,
    ].map((row) => [row.entryId, "image"] as const),
  ])

  const unlisted = payload?.unlisted ?? []
  const { open, aliases, resolve } = XPostsService.settleUnlisted(entries, unlisted)
  // An entry that took over a registered model keeps what it was registered as making and its
  // release date, when no board says: an arena often lists a model before any catalog dates it,
  // and discovery searches only dated models.
  const registeredDates = new Map<string, string>()
  for (const model of unlisted) {
    const entry = aliases.get(model.id)
    if (entry == null) continue
    if (model.makes != null && !makes.has(entry)) makes.set(entry, model.makes)
    if (model.releaseDate != null && !registeredDates.has(entry)) {
      registeredDates.set(entry, model.releaseDate)
    }
  }
  const models = [
    ...entries.flatMap((entry) =>
      benchmarked.has(entry.id)
        ? [
            {
              id: entry.id,
              name: entry.name,
              vendor: entry.vendor,
              releaseDate: entry.releaseDate ?? registeredDates.get(entry.id) ?? null,
              makes: makes.get(entry.id) ?? null,
            },
          ]
        : [],
    ),
    ...open.map((model) => ({ ...model, unlisted: true as const })),
  ]

  const registered = new Map(unlisted.map((model) => [model.id, model]))
  const filedAs = (id: string) => {
    const board = aliases.has(id) ? models.find((model) => model.id === resolve(id)) : undefined
    const own = registered.get(id)
    return board && own ? { ...board, id, name: own.name } : null
  }

  return { models, resolve, filedAs }
})

/** Every model posts can be filed under: the benchmarked ones and those no board lists yet. */
export const discoveryModels = createServerOnlyFn(
  async (): Promise<Array<DiscoveryModel>> => (await modelRoster()).models,
)

/** Searches X, Bluesky and Hacker News for new examples of every model in the roster. Run daily through the discover route. */
export const discoverPosts = createServerOnlyFn(async () =>
  XPostsService.discover(await discoveryModels()),
)

/** Loads the kept posts again from their sites. Run twice a day through the refresh route. */
export const refreshExamples = createServerOnlyFn((scope: RefreshScope) =>
  XPostsService.refresh(scope),
)

/** Of several instances on the same schedule, true for only the first to ask for `slot`. */
export const claimScheduledRun = createServerOnlyFn(
  (job: "discover" | `refresh-${RefreshScope}`, slot: string) => XPostsService.claim(job, slot),
)
