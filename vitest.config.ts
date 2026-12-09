import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"

const INTEGRATION = ["src/**/*.integration.test.{ts,tsx}", "dev/**/*.integration.test.{ts,tsx}"]

export default defineConfig({
  resolve: {
    alias: {
      "#": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  define: { "import.meta.env.BUILD_ID": JSON.stringify("test-build") },
  test: {
    environment: "node",
    // Tests keep their cache in memory and their database in PGlite, even from a shell that
    // exported the shared Redis's keys or Neon's URL.
    env: {
      UPSTASH_REDIS_REST_URL: "",
      UPSTASH_REDIS_REST_TOKEN: "",
      DATABASE_URL: "",
      X_POSTS_FIXTURE: "",
    },
    // Node 25+ defines its own `localStorage`, which is undefined without a backing file and
    // hides jsdom's from tests that render in a browser environment.
    execArgv: ["--no-experimental-webstorage"],
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["src/**/*.test.{ts,tsx}", "dev/**/*.test.{ts,tsx}"],
          exclude: INTEGRATION,
        },
      },
      {
        extends: true,
        // Integration tests run real storage, streams or renders, so they get longer to finish.
        test: { name: "integration", include: INTEGRATION, testTimeout: 30_000 },
      },
    ],
  },
})
