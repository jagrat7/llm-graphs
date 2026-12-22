import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { createServer } from "node:net"
import { fileURLToPath } from "node:url"

const BUILD = fileURLToPath(new URL("../.output/server/index.mjs", import.meta.url))
const READY_WITHIN_MS = 60_000

export function requireBuild() {
  if (!existsSync(BUILD)) throw new Error(`${BUILD} is missing: run \`bun run build\` first`)
}

function freePort() {
  return new Promise<number>((done, fail) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const address = probe.address()
      probe.close(() =>
        typeof address === "object" && address ? done(address.port) : fail(new Error("No port")),
      )
    })
  })
}

/** Serves the production build on a free port, with only `env` set, once `/` answers 200. */
export async function serveBuild(env: Record<string, string>, nodeArgs: string[] = []) {
  requireBuild()
  const port = await freePort()
  const server = spawn("node", [...nodeArgs, BUILD], {
    env: {
      PATH: process.env.PATH,
      NODE_ENV: "production",
      HOST: "127.0.0.1",
      PORT: String(port),
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  })
  let output = ""
  server.stdout.on("data", (chunk: Buffer) => (output += chunk))
  server.stderr.on("data", (chunk: Buffer) => (output += chunk))
  const origin = `http://127.0.0.1:${port}`
  const deadline = Date.now() + READY_WITHIN_MS
  while (
    (await fetch(origin).then(
      (response) => response.status,
      () => null,
    )) !== 200
  ) {
    if (server.exitCode != null || Date.now() > deadline) {
      server.kill("SIGKILL")
      throw new Error(`The build didn't answer / with 200:\n${output}`)
    }
    await new Promise((done) => setTimeout(done, 250))
  }
  return { origin, stop: () => server.kill("SIGKILL") }
}
