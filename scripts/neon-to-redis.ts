// Writes the examples and graph pins from Neon back into Redis as builds before Neon kept them,
// for rolling back to one. Without --write it only counts. A build before Neon loads the posts'
// content again itself, within six hours of the rollback.
//
//   bun scripts/neon-to-redis.ts           # counts what it would write
//   bun scripts/neon-to-redis.ts --write
//
// It uses DATABASE_URL, UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN from the environment.

import { Redis } from "@upstash/redis"

import { XPostsService } from "../src/server/services/x-posts"

/** How long builds before Neon kept the discovery record. */
const RECORD_TTL_SECONDS = 180 * 24 * 60 * 60

const write = process.argv.includes("--write")
const { record, pins } = await XPostsService.forRollback()

console.info(
  JSON.stringify(
    {
      posts: record.posts.length,
      seen: record.seen.length,
      blockedPosts: record.blockedPosts.length,
      blockedAuthors: record.blockedAuthors.length,
      runs: record.runs.length,
      pins: Object.keys(pins).length,
    },
    null,
    2,
  ),
)
if (!write) {
  console.info("Counted only: pass --write to write them to Redis.")
} else {
  const redis = Redis.fromEnv()
  // The pins hash is replaced whole, so a tab unpinned in Neon doesn't come back.
  const transaction = redis.multi()
  transaction.set(XPostsService.redisKeys.record, record, { ex: RECORD_TTL_SECONDS })
  transaction.del(XPostsService.redisKeys.pins)
  if (Object.keys(pins).length > 0) transaction.hset(XPostsService.redisKeys.pins, pins)
  await transaction.exec()
  console.info("Written to Redis.")
}
