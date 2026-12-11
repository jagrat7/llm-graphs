import { createServerFn, createServerOnlyFn } from "@tanstack/react-start"

import { ProvidersService, type MetricKey, type ProviderName } from "../services/providers"
import { XPostsService, type DiscoveryModel, type RefreshScope } from "../services/x-posts"
import { snapshot } from "./models"

const HIGHER_IS_BETTER: ReadonlyArray<MetricKey> = ["score", "tokensPerSecond"]

type Readings = Partial<Record<ProviderName, Partial<Record<MetricKey, number>>>>

export const examples = createServerFn({ method: "GET" }).handler(async () => {
  const [payload, { entries, logos, variants }] = await Promise.all([
    XPostsService.examples(),
    snapshot(),
  ])
  if (payload == null) return null

  const covered = new Set(
    payload.groups.flatMap((group) => (group.posts.length > 0 ? group.models : [])),
  )
  const best = new Map<string, Readings>()
  for (const source of ProvidersService.names) {
    for (const row of variants[source]) {
      if (!covered.has(row.entryId) || row.refused) continue
      const readings = best.get(row.entryId) ?? {}
      const fromSource = (readings[source] ??= {})
      for (const metric of HIGHER_IS_BETTER) {
        const value = row.metrics[metric]
        if (value != null) fromSource[metric] = Math.max(value, fromSource[metric] ?? -Infinity)
      }
      best.set(row.entryId, readings)
    }
  }
  const models = entries.flatMap((entry) =>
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
  )

  return { ...payload, models }
})

/** Every benchmarked model, as discovery sees it. */
export const discoveryModels = createServerOnlyFn(async (): Promise<Array<DiscoveryModel>> => {
  const { entries, variants } = await snapshot()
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

  return entries.flatMap((entry) =>
    benchmarked.has(entry.id)
      ? [
          {
            id: entry.id,
            name: entry.name,
            vendor: entry.vendor,
            releaseDate: entry.releaseDate,
            makes: makes.get(entry.id) ?? null,
          },
        ]
      : [],
  )
})

/** Searches X, Bluesky and Hacker News for new examples of every benchmarked model. Run daily through the discover route. */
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
