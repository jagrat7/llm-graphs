import { readFile } from "node:fs/promises"

import { env } from "#/env"
import { LEGACY_REDIS_KEYS } from "#/packages/contracts"

import { requireDatabase } from "../db/client"
import { claimRun } from "../db/job-runs"
import { copyToDatabase, redisFromDatabase, type RedisExamples } from "./copy"
import {
  discover,
  discoveryStats,
  listPosts,
  setBlocked,
  submit,
  type BlockTarget,
  type DiscoveryModel,
  type PostFilter,
  type SubmitOptions,
} from "./discovery"
import { refreshPosts, type RefreshScope } from "./refresh"
import { addUnlisted, fileUnderEntries, settleUnlisted, type NewUnlistedModel } from "./unlisted"
import { examplesView } from "./view"
import type { XPostsPayload } from "./x-posts"

export const XPostsService = {
  async examples() {
    if (env.X_POSTS_FIXTURE) {
      const fixture: XPostsPayload = JSON.parse(await readFile(env.X_POSTS_FIXTURE, "utf8"))
      return fixture
    }
    return examplesView()
  },

  /** Finds new example posts on X, Bluesky and Hacker News; the examples show them straight away. */
  discover: (models: ReadonlyArray<DiscoveryModel>) => discover(models),

  /** Keeps a user's links for one model, or screens an agent's finds and keeps the sure outputs. */
  submit: (
    posts: ReadonlyArray<string>,
    modelId: string,
    models: ReadonlyArray<DiscoveryModel>,
    options: SubmitOptions,
  ) => submit(posts, modelId, models, options),

  setBlocked: (target: BlockTarget, blocked: boolean) => setBlocked(target, blocked),

  /** Registers a model no board lists yet, so its posts can be kept; `entries` are the snapshot's. */
  addUnlisted: (model: NewUnlistedModel, entries: ReadonlyArray<{ id: string; name: string }>) =>
    addUnlisted(model, entries),
  /** Which unlisted models an entry now stands for, and which still wait for a board. */
  settleUnlisted,
  /** The groups with each settled model's posts under the entry that stands for it. */
  fileUnderEntries,

  /** Loads the kept posts again from their sites, for new counts and posts that went. */
  refresh: (scope: RefreshScope) => refreshPosts(scope),

  /** Claims a scheduled job's run, so of several instances only one runs it in each slot. */
  claim: (job: "discover" | `refresh-${RefreshScope}`, slot: string) =>
    claimRun(requireDatabase(), job, slot),

  /** `resolve` names the model a post's id now files under. */
  list: (filter: PostFilter, resolve?: (id: string) => string) => listPosts(filter, resolve),
  stats: (resolve?: (id: string) => string) => discoveryStats(resolve),

  /** Where the examples lived in Redis before Neon, for the scripts that copy them across. */
  redisKeys: LEGACY_REDIS_KEYS,
  /** Copies what Redis held into Neon, once, at the switch; scripts/redis-to-neon.ts runs it. */
  copyFromRedis: (redis: RedisExamples, options?: { dryRun?: boolean }) =>
    copyToDatabase(requireDatabase(), redis, options),
  /** What Redis held, built back from Neon, for rolling back; scripts/neon-to-redis.ts runs it. */
  forRollback: () => redisFromDatabase(requireDatabase()),
}

export type { UnlistedModel, XPost, XPostsPayload } from "./x-posts"
export type { NewUnlistedModel } from "./unlisted"
export type {
  BlockTarget,
  DiscoveryModel,
  DiscoveryReport,
  PostFilter,
  SubmittedBy,
} from "./discovery"
export type { RefreshReport, RefreshScope } from "./refresh"
