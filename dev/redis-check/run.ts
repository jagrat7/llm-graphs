/**
 * Loads the production build's pages for over a minute against a Redis of its own, then counts
 * the commands Redis received, as Redis itself counts them. A page view should cost nothing in
 * Redis between stamps checks, so the views may cost at most one command per VIEWS_PER_COMMAND of
 * them. A path that reads Redis on every view blows through that.
 *
 * The build runs offline, as Railway would with every source down: each source fails, which is
 * the path that read Redis on every Usage page view before 22b7ac2. Its Redis is a Compose
 * project of its own on REDIS_CHECK_PORT (default 8089), so the dev Redis is never touched.
 * Needs `bun run build` and Docker.
 */
import { execFileSync, spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { createServer } from "node:net"
import { fileURLToPath } from "node:url"

const ROOT = fileURLToPath(new URL("../..", import.meta.url))
const BUILD = fileURLToPath(new URL("../../.output/server/index.mjs", import.meta.url))
const OFFLINE = fileURLToPath(new URL("../mcp-stream-check/offline.mjs", import.meta.url))
const PROJECT = "llm-graphs-redis-check"
const REDIS_PORT = process.env.REDIS_CHECK_PORT ?? "8089"
/** compose.yaml's token for serverless-redis-http. */
const TOKEN = "local-dev-token"

/** What a visitor opens, each with its own server reads. */
const PAGES = [
  "/",
  "/?category=coding",
  "/examples",
  "/usage",
  "/usage?measure=mentions",
  "/usage?category=image",
]
/** Long enough for several stamps checks and a failing source's retry. */
const LOAD_FOR_MS = 75_000
const VIEWS_AT_ONCE = 4
/** Each visitor's pause between views. */
const VIEW_GAP_MS = 50
const VIEWS_PER_COMMAND = 10
/** Redis is quiet once its count holds this long with no one loading a page. */
const QUIET_MS = 10_000
const SETTLE_WITHIN_MS = 120_000
const READY_WITHIN_MS = 60_000
/** Commands the check and Compose's health check send, not the app. */
const NOT_THE_APP = new Set(["info", "config", "ping", "flushall", "hello", "client"])

function compose(...args: string[]) {
  return execFileSync("docker", ["compose", "-p", PROJECT, ...args], {
    cwd: ROOT,
    env: { ...process.env, REDIS_HTTP_PORT: REDIS_PORT },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  })
}

function redis(...args: string[]) {
  return compose("exec", "-T", "redis", "redis-cli", ...args)
}

/** The app's commands so far, by name, from Redis's own count. */
function commandCounts() {
  const counts = new Map<string, number>()
  for (const match of redis("INFO", "commandstats").matchAll(/^cmdstat_(\w+):calls=(\d+)/gm)) {
    if (!NOT_THE_APP.has(match[1])) counts.set(match[1], Number(match[2]))
  }
  return counts
}

const total = (counts: ReadonlyMap<string, number>) =>
  [...counts.values()].reduce((sum, calls) => sum + calls, 0)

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

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

async function startBuild() {
  const port = await freePort()
  const server = spawn("node", ["--import", OFFLINE, BUILD], {
    env: {
      PATH: process.env.PATH,
      NODE_ENV: "production",
      HOST: "127.0.0.1",
      PORT: String(port),
      UPSTASH_REDIS_REST_URL: `http://127.0.0.1:${REDIS_PORT}`,
      UPSTASH_REDIS_REST_TOKEN: TOKEN,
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
    await sleep(250)
  }
  return { origin, stop: () => server.kill("SIGKILL") }
}

async function view(origin: string, page: string) {
  const response = await fetch(origin + page)
  await response.arrayBuffer()
  if (!response.ok) throw new Error(`${page} answered ${response.status}`)
}

/** Waits until no command reaches Redis for QUIET_MS: every cold fill and refresh is done. */
async function settle() {
  const deadline = Date.now() + SETTLE_WITHIN_MS
  let last = total(commandCounts())
  let stillSince = Date.now()
  while (Date.now() - stillSince < QUIET_MS) {
    if (Date.now() > deadline) throw new Error(`Redis never went quiet: ${last} commands so far`)
    await sleep(1_000)
    const now = total(commandCounts())
    if (now !== last) [last, stillSince] = [now, Date.now()]
  }
}

if (!existsSync(BUILD)) throw new Error(`${BUILD} is missing: run \`bun run build\` first`)

compose("up", "-d", "--wait")
let stop = () => {}
try {
  redis("FLUSHALL")
  const build = await startBuild()
  stop = build.stop

  // Every page once, then again once their background work has finished, so what's left to
  // count is what a page view itself costs.
  for (const page of PAGES) await view(build.origin, page)
  await settle()
  for (const page of PAGES) await view(build.origin, page)
  await settle()
  // A server that can't reach Redis answers from memory and sends nothing, which would pass.
  const warmUp = total(commandCounts())
  if (warmUp === 0) throw new Error("The build never reached Redis: check its URL and token")
  console.log(`Warming up cost ${warmUp} Redis commands: cold fills and the snapshot`)

  redis("CONFIG", "RESETSTAT")
  let views = 0
  const started = Date.now()
  await Promise.all(
    Array.from({ length: VIEWS_AT_ONCE }, async (_, visitor) => {
      for (let next = visitor; Date.now() - started < LOAD_FOR_MS; next += VIEWS_AT_ONCE) {
        await view(build.origin, PAGES[next % PAGES.length])
        views += 1
        await sleep(VIEW_GAP_MS)
      }
    }),
  )
  const seconds = (Date.now() - started) / 1000
  const counts = commandCounts()
  const spent = total(counts)
  const allowed = Math.floor(views / VIEWS_PER_COMMAND)

  console.log(`${views} page views over ${seconds.toFixed(1)} s cost ${spent} Redis commands`)
  for (const [name, calls] of [...counts].toSorted(([, a], [, b]) => b - a)) {
    console.log(`  ${name.padEnd(12)} ${calls}`)
  }
  if (spent > allowed) {
    console.error(
      `\nOver budget: at most ${allowed} (one per ${VIEWS_PER_COMMAND} views). Something reads Redis on page views; the counts above say which command.`,
    )
    process.exitCode = 1
  } else {
    console.log(`\nWithin budget: at most ${allowed} (one per ${VIEWS_PER_COMMAND} views).`)
  }
} finally {
  stop()
  compose("down", "-v")
}
// The server's pipes would keep this process waiting on them.
process.exit()
