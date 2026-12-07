// Copies the example posts, their content, the block lists, the seen posts, the runs and the graph
// pins from Redis into Neon, once, at the switch to Neon. It only reads Redis, and once Neon has the
// copy it writes nothing, so it's safe to run again. Until it runs, the app refuses to change the
// examples.
//
//   bun scripts/redis-to-neon.ts --dry-run   # counts what it would copy
//   bun scripts/redis-to-neon.ts
//
// It uses UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN and DATABASE_URL from the environment.

import { Redis } from "@upstash/redis"

import { XPostsService } from "../src/server/services/x-posts"

const dryRun = process.argv.includes("--dry-run")
const redis = Redis.fromEnv()

const [record, examples, pins] = await Promise.all([
  redis.get(XPostsService.redisKeys.record),
  redis.get(XPostsService.redisKeys.examples),
  redis.hgetall(XPostsService.redisKeys.pins),
])
if (record == null)
  throw new Error(`Redis has no ${XPostsService.redisKeys.record}: check UPSTASH_REDIS_REST_URL`)

const report = await XPostsService.copyFromRedis({ record, examples, pins }, { dryRun })
console.info(JSON.stringify(report, null, 2))
console.info(
  report.alreadyCopied
    ? "Neon already has the copy, so nothing was written."
    : dryRun
      ? "Dry run: nothing was written."
      : "Copied.",
)
