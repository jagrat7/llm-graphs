import { createServerFn, createServerOnlyFn } from "@tanstack/react-start"

import { ProvidersService } from "../services/providers"
import { XPostsService, type DiscoveryModel, type RefreshScope } from "../services/x-posts"
import { nameId } from "../services/usage/match"
import { bestReadings } from "./example-readings"
import { snapshot } from "./models"

export const examples = createServerFn({ method: "GET" }).handler(async () => {
  const [payload, { entries, logos, variants }, listed] = await Promise.all([
    XPostsService.examples(),
    snapshot(),
    XPostsService.openRouterModels(),
  ])
  if (payload == null) return null

  const covered = new Set(
    payload.groups.flatMap((group) => (group.posts.length > 0 ? group.models : [])),
  )
  const best = bestReadings(variants, covered)
  const onBoards = entries.flatMap((entry) =>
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
            /** The id it had while only OpenRouter listed it, for links made then. */
            formerId: nameId(entry.name),
          },
        ]
      : [],
  )

  const unlisted = XPostsService.unlistedOnPage(payload.groups, { entries, logos }, listed)
  const models = [
    ...onBoards,
    ...unlisted.map((model) => ({
      ...model,
      best: best.get(model.id) ?? {},
      formerId: model.id,
    })),
  ]
  return { ...payload, models }
})

/** Every model posts can be filed under: the app's own, then those only OpenRouter lists so far. */
export const discoveryModels = createServerOnlyFn(async (): Promise<Array<DiscoveryModel>> => {
  const [{ entries, logos, variants }, listed] = await Promise.all([
    snapshot(),
    XPostsService.openRouterModels(),
  ])
  const added = XPostsService.openRouterAdds({ entries, logos }, listed)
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

  const known = entries.flatMap((entry) =>
    benchmarked.has(entry.id)
      ? [
          {
            id: entry.id,
            name: entry.name,
            vendor: entry.vendor,
            releaseDate: entry.releaseDate,
            makes: makes.get(entry.id) ?? added.makes.get(entry.id) ?? null,
          },
        ]
      : [],
  )
  return [...known, ...added.unlisted]
})

/** Searches X, Bluesky and Hacker News for new examples of the most mentioned new models. Run daily through the discover route. */
export const discoverPosts = createServerOnlyFn(async () =>
  XPostsService.discover(await discoveryModels()),
)

/**
 * Moves kept posts to their models' current ids, then loads them again from their sites. Run twice
 * a day through the refresh route.
 */
export const refreshExamples = createServerOnlyFn(async (scope: RefreshScope) => {
  const { entries, logos } = await snapshot()
  const refiled = await XPostsService.refile({ entries, logos })
  return { ...(await XPostsService.refresh(scope)), refiled }
})

/** Of several instances on the same schedule, true for only the first to ask for `slot`. */
export const claimScheduledRun = createServerOnlyFn(
  (job: "discover" | `refresh-${RefreshScope}`, slot: string) => XPostsService.claim(job, slot),
)
