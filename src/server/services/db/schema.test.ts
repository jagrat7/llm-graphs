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

/** Postgres's own form: a space for the T, microseconds without trailing zeros, `+05` or `+05:30`. */
function postgresText(date: Date, offsetMinutes: number, micros: number) {
  const wall = new Date(date.getTime() + offsetMinutes * 60_000).toISOString()
  const fraction = `${wall.slice(20, 23)}${String(micros).padStart(3, "0")}`.replace(/0+$/, "")
  const sign = offsetMinutes < 0 ? "-" : "+"
  const hours = String(Math.trunc(Math.abs(offsetMinutes) / 60)).padStart(2, "0")
  const minutes = Math.abs(offsetMinutes) % 60
  const offset = `${sign}${hours}${minutes ? `:${String(minutes).padStart(2, "0")}` : ""}`
  return `${wall.slice(0, 10)} ${wall.slice(11, 19)}${fraction ? `.${fraction}` : ""}${offset}`
}

describe("timestamp columns", () => {
  it.prop([anyDate])("read a date as its ISO string, and an ISO string as itself", (date) => {
    expect(read(date)).toBe(date.toISOString())
    expect(read(date.toISOString())).toBe(date.toISOString())
  })

  it.prop([
    anyDate,
    fc.oneof(
      fc.integer({ min: -12, max: 14 }).map((hours) => hours * 60),
      fc.constantFrom(330, 345, 570, -210, -570, 765),
    ),
    fc.integer({ min: 0, max: 999 }),
  ])(
    "read Postgres's text for any instant at any offset as that instant, to the millisecond",
    (date, offsetMinutes, micros) => {
      expect(read(postgresText(date, offsetMinutes, micros))).toBe(date.toISOString())
    },
  )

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
    30_000,
  )
})
