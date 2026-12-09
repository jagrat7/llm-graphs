import { fc, it } from "@fast-check/vitest"
import { sql } from "drizzle-orm"
import { describe, expect } from "vitest"

import { jobRuns, posts } from "./schema"
import { useTestDatabase } from "./test-database"

/** The app's reading of a timestamp: PGlite answers with a Date, Neon with Postgres's text. */
const read = (value: string | Date) => posts.foundAt.mapFromDriverValue(value)

const anyDate = fc.date({
  min: new Date("0001-01-02T00:00:00.000Z"),
  max: new Date("9999-12-30T23:59:59.999Z"),
  noInvalidDate: true,
})

describe("timestamp columns", () => {
  it.prop(
    [
      fc.oneof(
        fc.tuple(anyDate, fc.constant("UTC")),
        // Before standard time, Postgres answers with local mean time, `-07:52:58`, which isn't ISO.
        fc.tuple(
          fc.date({
            min: new Date("1970-01-01T00:00:00.000Z"),
            max: new Date("2200-01-01T00:00:00.000Z"),
            noInvalidDate: true,
          }),
          fc.constantFrom(
            "America/Los_Angeles",
            "America/St_Johns",
            "Asia/Kolkata",
            "Asia/Kathmandu",
            "Pacific/Chatham",
          ),
        ),
      ),
    ],
    { numRuns: 25 },
  )(
    "read back the instant Postgres stored, in whatever time zone its session answers",
    async ([date, zone]) => {
      const { db } = await useTestDatabase()
      const iso = date.toISOString()
      await db.execute(sql.raw(`set time zone '${zone}'`))
      try {
        const { rows } = await db.execute<{ text: string }>(
          sql`select ${iso}::timestamptz::text as text`,
        )
        expect(read(rows[0]?.text ?? "")).toBe(iso)

        await db.insert(jobRuns).values({ job: "refresh-all", slot: "a", startedAt: iso })
        expect(await db.select({ startedAt: jobRuns.startedAt }).from(jobRuns)).toEqual([
          { startedAt: iso },
        ])
      } finally {
        await db.execute(sql`reset time zone`)
      }
    },
  )
})
