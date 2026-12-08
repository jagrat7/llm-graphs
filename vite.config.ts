import tailwindcss from "@tailwindcss/vite"
import { devtools } from "@tanstack/devtools-vite"
import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import viteReact from "@vitejs/plugin-react"
import { nitro } from "nitro/vite"
import { fileURLToPath } from "node:url"
import { defineConfig } from "vite"

import { SCHEDULED_TASKS } from "./src/packages/contracts/schedules"

/**
 * One id per build, shared by every server instance running it and new on the next build, on any
 * host. It versions the snapshot's ETag and the snapshot instances share through Redis.
 */
const BUILD_ID = crypto.randomUUID()

const config = defineConfig({
  resolve: { tsconfigPaths: true },
  define: { "import.meta.env.BUILD_ID": JSON.stringify(BUILD_ID) },
  plugins: [
    devtools(),
    nitro({
      handlers: [
        { route: "/**", middleware: true, handler: "./src/server/middleware/forwarded-proto.ts" },
      ],
      rollupConfig: { external: [/^@sentry\//] },
      experimental: { tasks: true },
      tasks: {
        [SCHEDULED_TASKS.discover.name]: {
          handler: fileURLToPath(new URL("src/server/tasks/x-posts-discover.ts", import.meta.url)),
        },
        [SCHEDULED_TASKS.refresh.name]: {
          handler: fileURLToPath(new URL("src/server/tasks/x-posts-refresh.ts", import.meta.url)),
        },
      },
      scheduledTasks: Object.fromEntries(
        Object.values(SCHEDULED_TASKS).map((task) => [task.cron, [task.name]]),
      ),
    }),
    tailwindcss(),
    tanstackStart({
      server: { entry: "server/entry.ts" },
      router: {
        entry: "ui/router.tsx",
        routesDirectory: "ui/routes",
        generatedRouteTree: "ui/routeTree.gen.ts",
      },
    }),
    viteReact(),
  ],
})

export default config
