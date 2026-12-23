import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"

import { env } from "#/env"
import { LEGACY_REDIS_KEYS } from "#/packages/contracts"

import { runInBackground } from "../background"
import { sharedSourceCache } from "../cache/cache"
import { requireDatabase } from "../db/client"
import { claimRun } from "../db/job-runs"
import type { ModelSnapshot } from "../model-aggregator"
import { copyToDatabase, redisFromDatabase, type RedisExamples } from "./copy"
import { discover } from "./discovery"
import { replayLedger } from "./ledger"
import {
  discoveryStats,
  listPosts,
  refilePosts,
  setBlocked,
  submit,
  type BlockTarget,
  type PostFilter,
  type SubmitOptions,
} from "./library"
import { OpenRouterModels, type OpenRouterModel } from "./open-router-models"
import { refreshPosts, type RefreshScope } from "./refresh"
import { releasesFrom, type Releases } from "./releases"
import { examplesView } from "./view"
import type { XPostsPayload } from "./post"

const openRouterModels = new OpenRouterModels()
const NONE_LISTED: ReadonlyArray<OpenRouterModel> = []

/** Each payload stays the same object until the examples change, so its posts are hashed once. */
const postTags = new WeakMap<XPostsPayload, string>()

function postsTag(payload: XPostsPayload) {
  const known = postTags.get(payload)
  if (known) return known
  const tag = createHash("sha256").update(JSON.stringify(payload.posts)).digest("hex").slice(0, 32)
  postTags.set(payload, tag)
  return tag
}

export const XPostsService = {
  async examples() {
    if (env.X_POSTS_FIXTURE) {
      const fixture: XPostsPayload = JSON.parse(await readFile(env.X_POSTS_FIXTURE, "utf8"))
      return fixture
    }
    return examplesView()
  },

  /** Every post on the page, with a tag that changes only when one of them does. */
  async taggedPosts() {
    const payload = await XPostsService.examples()
    return payload && { tag: postsTag(payload), posts: payload.posts }
  },

  /**
   * Every model posts can be filed under, from the app's snapshot and OpenRouter's catalog, which is
   * left out until its first copy lands.
   */
  async releases(snapshot: ModelSnapshot): Promise<Releases> {
    const cached = await sharedSourceCache().read(openRouterModels, runInBackground)
    return releasesFrom(snapshot, cached?.payload.rows ?? NONE_LISTED)
  },

  /** Finds new example posts on X, Bluesky and Hacker News; the examples show them straight away. */
  discover: (releases: Releases) => discover(releases),

  /** Keeps a user's links for one model, or screens an agent's finds and keeps the sure outputs. */
  submit: (
    posts: ReadonlyArray<string>,
    modelId: string,
    releases: Releases,
    options: SubmitOptions,
  ) => submit(posts, modelId, releases, options),

  setBlocked: (target: BlockTarget, blocked: boolean) => setBlocked(target, blocked),

  /** Loads the kept posts again from their sites, for new counts and posts that went. */
  refresh: (scope: RefreshScope) => refreshPosts(scope),

  refile: refilePosts,

  /** Claims a scheduled job's run, so of several instances only one runs it in each slot. */
  claim: (job: "discover" | `refresh-${RefreshScope}`, slot: string) =>
    claimRun(requireDatabase(), job, slot),

  list: (filter: PostFilter) => listPosts(filter),
  stats: () => discoveryStats(),
  /** What today's rules make of every post seen, per release; scripts/replay-examples.ts prints it. */
  replay: () => replayLedger(),

  /** Where the examples lived in Redis before Neon, for the scripts that copy them across. */
  redisKeys: LEGACY_REDIS_KEYS,
  /** Copies what Redis held into Neon, once, at the switch; scripts/redis-to-neon.ts runs it. */
  copyFromRedis: (redis: RedisExamples, options?: { dryRun?: boolean }) =>
    copyToDatabase(requireDatabase(), redis, options),
  /** What Redis held, built back from Neon, for rolling back; scripts/neon-to-redis.ts runs it. */
  forRollback: () => redisFromDatabase(requireDatabase()),
}

export type { DiscoveryReport } from "./intake"
export type { BlockTarget, PostFilter, SubmittedBy } from "./library"
export type { XPost, XPostsPayload } from "./post"
export type { RefreshReport, RefreshScope } from "./refresh"
