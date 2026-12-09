import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"

import { MemoryStore } from "./cache"

/** What a caller does to a lock: take it, let go, extend it, or wait. */
const step = fc.oneof(
  fc.record({ act: fc.constant("acquire" as const), ttl: fc.integer({ min: 1, max: 60 }) }),
  fc.record({ act: fc.constant("release" as const), holder: fc.nat({ max: 2 }) }),
  fc.record({
    act: fc.constant("extend" as const),
    holder: fc.nat({ max: 2 }),
    ttl: fc.integer({ min: 1, max: 60 }),
  }),
  fc.record({ act: fc.constant("wait" as const), ms: fc.integer({ min: 0, max: 90_000 }) }),
)

it.prop([fc.array(step, { minLength: 4, maxLength: 40, size: "medium" })], { numRuns: 300 })(
  "lets one caller hold a lock at a time, and only its holder release or extend it before it expires",
  async (steps) => {
    const clock = { now: 0 }
    const store = new MemoryStore(() => clock.now)
    const tokens: Array<string> = []
    let held: { token: string; expiresAt: number } | undefined

    for (const action of steps) {
      const live = held && held.expiresAt > clock.now ? held : undefined
      if (action.act === "wait") clock.now += action.ms
      else if (action.act === "acquire") {
        const token = await store.acquireLock("lock", action.ttl)
        expect(token == null).toBe(live != null)
        if (token) {
          expect(tokens).not.toContain(token)
          tokens.push(token)
          held = { token, expiresAt: clock.now + action.ttl * 1000 }
        }
      } else if (tokens.length > 0) {
        const token = tokens[Math.max(0, tokens.length - 1 - action.holder)]
        if (action.act === "release") {
          await store.releaseLock("lock", token)
          if (held?.token === token) held = undefined
        } else {
          await store.extendLock("lock", token, action.ttl)
          if (live?.token === token) held = { token, expiresAt: clock.now + action.ttl * 1000 }
        }
      }
    }
  },
)
