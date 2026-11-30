import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"

export default defineConfig({
  root: fileURLToPath(new URL("../..", import.meta.url)),
  test: {
    include: ["dev/mcp-stream-check/*.e2e.ts"],
    globalSetup: ["dev/mcp-stream-check/server.ts"],
    environment: "node",
    testTimeout: 15_000,
    hookTimeout: 60_000,
    reporters: ["verbose"],
  },
})
