// Applies the migrations in src/server/services/db/migrations to the Neon branch DATABASE_URL
// points at. Run it before deploying a build that needs them:
//
//   bun run db:migrate

import { neon } from "@neondatabase/serverless"
import { drizzle } from "drizzle-orm/neon-http"
import { migrate } from "drizzle-orm/neon-http/migrator"

const url = process.env.DATABASE_URL
if (!url) throw new Error("Set DATABASE_URL to the Neon branch to migrate")

await migrate(drizzle({ client: neon(url) }), {
  migrationsFolder: new URL("../src/server/services/db/migrations", import.meta.url).pathname,
})
console.info(`Migrated ${new URL(url).host}`)
