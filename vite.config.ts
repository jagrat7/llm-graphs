import tailwindcss from "@tailwindcss/vite"
import { devtools } from "@tanstack/devtools-vite"
import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import viteReact from "@vitejs/plugin-react"
import { nitro } from "nitro/vite"
import { defineConfig } from "vite"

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
      preset: process.env.VERCEL ? "vercel" : "node-server",
      handlers: [
        { route: "/**", middleware: true, handler: "./src/server/middleware/forwarded-proto.ts" },
      ],
      rollupConfig: { external: [/^@sentry\//] },
      vercel: {
        config: { version: 3, crons: [{ path: "/api/x-posts/discover", schedule: "0 6 * * *" }] },
      },
    }),
    tailwindcss(),
    tanstackStart({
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
