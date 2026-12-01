import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { createServer } from "node:net"
import { fileURLToPath } from "node:url"
import type { TestProject } from "vitest/node"

declare module "vitest" {
  export interface ProvidedContext {
    mcp: { url: string; secret: string }
  }
}

const BUILD = fileURLToPath(new URL("../../.output/server/index.mjs", import.meta.url))
const OFFLINE = fileURLToPath(new URL("offline.mjs", import.meta.url))
const READY_WITHIN_MS = 30_000

function freePort() {
  return new Promise<number>((resolve, reject) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const address = probe.address()
      probe.close(() =>
        typeof address === "object" && address
          ? resolve(address.port)
          : reject(new Error("No free port")),
      )
    })
  })
}

/** Starts the production build the way Railway does, with outbound requests stubbed by offline.mjs. */
async function startBuild() {
  if (!existsSync(BUILD)) throw new Error(`${BUILD} is missing: run \`bun run build\` first`)

  const port = await freePort()
  const url = `http://127.0.0.1:${port}/api/mcp`
  const secret = crypto.randomUUID()
  const server = spawn("node", ["--import", OFFLINE, BUILD], {
    env: {
      PATH: process.env.PATH,
      NODE_ENV: "production",
      HOST: "127.0.0.1",
      PORT: String(port),
      MCP_SECRET: secret,
    },
    stdio: ["ignore", "pipe", "pipe"],
  })
  let output = ""
  server.stdout.on("data", (chunk: Buffer) => (output += chunk))
  server.stderr.on("data", (chunk: Buffer) => (output += chunk))
  const exited = new Promise<never>((_, reject) =>
    server.once("exit", (code) => reject(new Error(`Server exited (${code}):\n${output}`))),
  )

  const deadline = Date.now() + READY_WITHIN_MS
  for (;;) {
    const status = await Promise.race([
      fetch(url).then(
        (response) => response.status,
        () => null,
      ),
      exited,
    ])
    if (status === 401) break
    if (Date.now() > deadline) {
      server.kill()
      throw new Error(`/api/mcp didn't answer 401 within ${READY_WITHIN_MS}ms:\n${output}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  return { url, secret, stop: () => server.kill() }
}

/**
 * Starts the production build with a random MCP_SECRET and no other secrets, or with MCP_URL and
 * MCP_SECRET set, checks the server already running there.
 */
export default async function startServer(project: TestProject) {
  const { MCP_URL, MCP_SECRET } = process.env
  if (MCP_URL && !MCP_SECRET) throw new Error("MCP_URL needs MCP_SECRET too")
  const { url, secret, stop } =
    MCP_URL && MCP_SECRET
      ? { url: MCP_URL, secret: MCP_SECRET, stop: () => true }
      : await startBuild()
  project.provide("mcp", { url, secret })
  return stop
}
