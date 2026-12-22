import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"

import { useDatabase } from "../db/client"
import { discoveryStats, listPosts, setBlocked, submittedBy } from "./library"

// Regression: 07b1d88, the MCP's reads threw on a server without a database.
it("reads nothing kept without a database, and refuses to change anything", async () => {
  useDatabase(null)

  expect(await discoveryStats()).toMatchObject({ kept: 0, shown: 0, seen: 0, runs: [] })
  expect(await listPosts({})).toEqual({ total: 0, posts: [] })
  await expect(setBlocked({ author: "spammer" }, true)).rejects.toThrow("DATABASE_URL isn't set")
})

const intent = fc.record(
  {
    from: fc.constantFrom("user" as const, "agent" as const),
    screen: fc.boolean(),
  },
  { requiredKeys: [] },
)

it.prop([intent])(
  "takes who found the links from from or the older screen, and never guesses",
  (options) => {
    const legacy = options.screen == null ? undefined : options.screen ? "agent" : "user"
    const said = [options.from, legacy].filter((each) => each != null)
    if (said.length === 0 || new Set(said).size > 1) {
      expect(() => submittedBy(options)).toThrow()
    } else {
      expect(submittedBy(options)).toBe(said[0])
    }
  },
)
