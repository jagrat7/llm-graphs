import { defineConfig } from "drizzle-kit"

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/server/services/db/schema.ts",
  out: "./src/server/services/db/migrations",
  dbCredentials: { url: process.env.DATABASE_URL ?? "" },
})
