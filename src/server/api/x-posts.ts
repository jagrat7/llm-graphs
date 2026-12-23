import { createServerFn, createServerOnlyFn } from "@tanstack/react-start"

import { XPostsService, type RefreshScope } from "../services/x-posts"
import { bestReadings } from "./example-readings"
import { snapshot } from "./models"

/**
 * What the examples page is laid out from: which posts each model has, what orders them, and the
 * models themselves. The posts' own content is `taggedPosts`.
 */
export const examples = createServerFn({ method: "GET" }).handler(async () => {
  const [payload, modelSnapshot] = await Promise.all([XPostsService.examples(), snapshot()])
  if (payload == null) return null

  const shown = (await XPostsService.releases(modelSnapshot)).onPage(payload.groups)
  const best = bestReadings(modelSnapshot.variants, new Set(shown.map((model) => model.id)))
  const models = shown.map((model) => ({ ...model, best: best.get(model.id) ?? {} }))
  const vendors = new Set(models.flatMap((model) => model.vendor ?? []))
  return {
    groups: payload.groups,
    order: payload.posts.map((post) => ({
      id: post.id,
      postedAt: post.postedAt,
      score: post.source === "hn" ? post.points : post.likes,
    })),
    models,
    logos: Object.fromEntries(
      Object.entries(modelSnapshot.logos).filter(([vendor]) => vendors.has(vendor)),
    ),
  }
})

/**
 * Every post on the examples page, as its card and dialog show it, with a tag for HTTP caching.
 * Null while the examples can't be read. Server-only: the browser fetches them as plain JSON.
 */
export const taggedPosts = createServerOnlyFn(() => XPostsService.taggedPosts())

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
