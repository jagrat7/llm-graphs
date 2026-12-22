import { createServerFn, createServerOnlyFn } from "@tanstack/react-start"

import { XPostsService, type RefreshScope } from "../services/x-posts"
import { bestReadings } from "./example-readings"
import { snapshot } from "./models"

export const examples = createServerFn({ method: "GET" }).handler(async () => {
  const [payload, modelSnapshot] = await Promise.all([XPostsService.examples(), snapshot()])
  if (payload == null) return null

  const shown = (await XPostsService.releases(modelSnapshot)).onPage(payload.groups)
  const best = bestReadings(modelSnapshot.variants, new Set(shown.map((model) => model.id)))
  const models = shown.map((model) => ({ ...model, best: best.get(model.id) ?? {} }))
  return { ...payload, models }
})

/** Every model posts can be filed under: the app's own, then those only OpenRouter lists so far. */
export const currentReleases = createServerOnlyFn(async () =>
  XPostsService.releases(await snapshot()),
)

/** Searches X, Bluesky and Hacker News for new examples of the most mentioned new models. Run daily through the discover route. */
export const discoverPosts = createServerOnlyFn(async () =>
  XPostsService.discover(await currentReleases()),
)

/**
 * Moves kept posts to their models' current ids, then loads them again from their sites. Run twice
 * a day through the refresh route.
 */
export const refreshExamples = createServerOnlyFn(async (scope: RefreshScope) => {
  const refiled = await XPostsService.refile(await currentReleases())
  return { ...(await XPostsService.refresh(scope)), refiled }
})

/** Of several instances on the same schedule, true for only the first to ask for `slot`. */
export const claimScheduledRun = createServerOnlyFn(
  (job: "discover" | `refresh-${RefreshScope}`, slot: string) => XPostsService.claim(job, slot),
)
