/**
 * Says whether a change can affect the UI Bombadil explores, and how long to explore it for, so
 * CI skips Bombadil when a change can't reach the UI and spends less time on a small one. Reads
 * changed paths (one per line) on stdin and prints `ui=true|false` and `time_limit=<n>m`, in the
 * form `$GITHUB_OUTPUT` takes. `--base <rev>` (default `HEAD^1`) is what the change lands on, and
 * `--head <rev>` what it is, when it isn't the working tree.
 *
 * A change touches the UI when it changes a file the UI imports, directly or through other
 * files, or something every page depends on: the build config, `public/`, Nitro's middleware,
 * Bombadil's own setup, or a package the UI or the build loads. One of those gets the full time;
 * otherwise the time grows with the number of UI files changed.
 */
import { execFileSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { parseArgs } from "node:util"
import ts from "typescript"

const ROOT = resolve(import.meta.dirname, "../..")

/** Files that shape every page, or Bombadil itself, whatever in them changed. */
const WHOLE_APP = [
  "public/",
  "src/server/middleware/",
  "dev/bombadil/",
  ".github/workflows/bombadil.yml",
  "vite.config.ts",
  "tsr.config.json",
]

/** The build reads only these compiler options; the rest are for type checking. */
const BUILD_COMPILER_OPTIONS = ["paths", "baseUrl", "jsx", "jsxImportSource"]

/**
 * The `package.json` fields that decide how the app's own modules resolve. Dependencies,
 * overrides and patches reach the app through `bun.lock`, which is judged on its own.
 */
const PACKAGE_FIELDS = ["imports", "type"]

/** The time for a change to this many UI files, up to the last entry's cap. */
const TIME_LIMITS: [files: number, limit: string][] = [
  [2, "1m"],
  [5, "2m"],
  [Infinity, "3m"],
]

const SOURCE = /\.(tsx?|jsx?|css)$/
const TEST = /\.test\.[jt]sx?$/
const EXTENSIONS = ["", ".ts", ".tsx", ".js", ".jsx", "/index.ts", "/index.tsx"]

const { values: options } = parseArgs({
  options: { base: { type: "string", default: "HEAD^1" }, head: { type: "string" } },
})

function specifiers(file: string): string[] {
  const code = readFileSync(join(ROOT, file), "utf8")
  if (file.endsWith(".css")) {
    return [...code.matchAll(/@import\s+(?:url\()?["']([^"']+)["']/g)].map(
      (match) => match[1] ?? "",
    )
  }
  return ts.preProcessFile(code, true, true).importedFiles.map((entry) => entry.fileName)
}

function isLocal(specifier: string) {
  return specifier.startsWith(".") || specifier.startsWith("#/") || specifier.startsWith("@/")
}

/** The npm package a bare specifier names, or null for `node:` and virtual modules. */
function packageName(specifier: string): string | null {
  if (specifier.startsWith("node:") || specifier.includes(":")) return null
  const parts = specifier.split("/")
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] ?? null)
}

function resolveImport(from: string, specifier: string): string | null {
  const base =
    specifier.startsWith("#/") || specifier.startsWith("@/")
      ? join(ROOT, "src", specifier.slice(2))
      : resolve(ROOT, dirname(from), specifier)
  for (const extension of EXTENSIONS) {
    const candidate = base + extension
    if (existsSync(candidate) && statSync(candidate).isFile()) return relative(ROOT, candidate)
  }
  return null
}

/**
 * Server routes (a route file with no `component`) the UI never calls or links to, such as the
 * MCP, discovery and health endpoints. A route counts as called when its URL appears in UI code.
 */
function isRoute(file: string) {
  return file.startsWith("src/ui/routes/") || file === "src/ui/routeTree.gen.ts"
}

function unreachableServerRoutes(files: string[]): Set<string> {
  const uiCode = files
    .filter((file) => !isRoute(file))
    .map((file) => readFileSync(join(ROOT, file), "utf8"))
    .join("\n")
  const unreachable = new Set<string>()
  for (const file of files.filter(isRoute)) {
    const code = readFileSync(join(ROOT, file), "utf8")
    const path = code.match(/createFileRoute\(\s*["']([^"']+)["']/)?.[1]
    if (!path || code.includes("component")) continue
    if (!uiCode.includes(path)) unreachable.add(file)
  }
  return unreachable
}

/** The files the UI is built from, and the packages they and the build config import. */
function uiGraph(): { files: Set<string>; packages: Set<string> } {
  const uiSources = readdirSync(join(ROOT, "src/ui"), { recursive: true, encoding: "utf8" })
    .map((file) => join("src/ui", file))
    .filter((file) => SOURCE.test(file) && !TEST.test(file))
  const skip = unreachableServerRoutes(uiSources)
  const files = new Set<string>()
  const packages = new Set<string>()
  const queue = [...uiSources.filter((file) => !skip.has(file)), "vite.config.ts"]
  while (queue.length > 0) {
    const file = queue.pop()
    if (file === undefined) break
    if (files.has(file) || skip.has(file)) continue
    files.add(file)
    for (const specifier of specifiers(file)) {
      if (!isLocal(specifier)) {
        const name = packageName(specifier)
        if (name) packages.add(name)
        continue
      }
      const target = resolveImport(file, specifier)
      if (target && SOURCE.test(target) && !files.has(target)) queue.push(target)
    }
  }
  files.delete("vite.config.ts")
  return { files, packages }
}

function atRevision(revision: string, file: string): string | null {
  try {
    return execFileSync("git", ["show", `${revision}:${file}`], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      maxBuffer: 1 << 28,
    })
  } catch {
    return null
  }
}

function atBase(file: string): string | null {
  return atRevision(options.base, file)
}

function now(file: string): string | null {
  if (options.head) return atRevision(options.head, file)
  return existsSync(join(ROOT, file)) ? readFileSync(join(ROOT, file), "utf8") : null
}

/** Parses JSON with comments and trailing commas, as `tsconfig.json` and `bun.lock` hold. */
function parseJsonc(text: string | null): Record<string, unknown> | null {
  if (text === null) return null
  const parsed: unknown = ts.parseConfigFileTextToJson("file.json", text).config
  return parsed && typeof parsed === "object" ? Object.fromEntries(Object.entries(parsed)) : null
}

function pick(object: unknown, keys: string[], keep: boolean): string {
  const entries = Object.entries(object && typeof object === "object" ? object : {})
  return JSON.stringify(
    entries
      .filter(([key]) => keys.includes(key) === keep)
      .toSorted(([a], [b]) => a.localeCompare(b)),
  )
}

type LockEntry = [
  id: string,
  registry: string,
  info: Record<string, Record<string, string>>,
  hash?: string,
]

/** Every package `roots` load at runtime as `bun.lock` resolves it: its version and hash. */
function resolvedClosure(lockText: string | null, roots: Set<string>): Map<string, string> {
  const lock = parseJsonc(lockText)
  const packages = (lock?.packages ?? {}) as Record<string, LockEntry>
  const resolved = new Map<string, string>()
  const queue = [...roots]
  while (queue.length > 0) {
    const key = queue.pop()
    if (key === undefined) break
    if (resolved.has(key)) continue
    const entry = packages[key]
    if (!entry) continue
    resolved.set(key, `${entry[0]} ${entry[3] ?? ""}`)
    const { dependencies = {}, optionalDependencies = {}, peerDependencies = {} } = entry[2] ?? {}
    for (const dependency of Object.keys({
      ...dependencies,
      ...optionalDependencies,
      ...peerDependencies,
    })) {
      const nested = `${key}/${dependency}`
      queue.push(nested in packages ? nested : dependency)
    }
  }
  return resolved
}

/** Why a change to this file reaches every page, or null when it doesn't. */
function wholeAppReason(file: string, packages: Set<string>): string | null {
  if (WHOLE_APP.some((path) => (path.endsWith("/") ? file.startsWith(path) : file === path))) {
    return "shapes every page"
  }
  if (file === "tsconfig.json") {
    const [before, after] = [atBase(file), now(file)].map(
      (text) => parseJsonc(text)?.compilerOptions,
    )
    return pick(before, BUILD_COMPILER_OPTIONS, true) === pick(after, BUILD_COMPILER_OPTIONS, true)
      ? null
      : "changes how the build resolves or compiles"
  }
  if (file === "package.json") {
    const [before, after] = [atBase(file), now(file)].map((text) => parseJsonc(text))
    return pick(before, PACKAGE_FIELDS, true) === pick(after, PACKAGE_FIELDS, true)
      ? null
      : "changes how modules resolve"
  }
  if (file === "bun.lock") {
    const before = resolvedClosure(atBase(file), packages)
    const after = resolvedClosure(now(file), packages)
    const moved = [...new Set([...before.keys(), ...after.keys()])].filter(
      (name) => before.get(name) !== after.get(name),
    )
    return moved.length === 0
      ? null
      : `changes packages the app loads: ${moved.slice(0, 5).join(", ")}${moved.length > 5 ? ", …" : ""}`
  }
  return null
}

const changed = readFileSync(0, "utf8")
  .split("\n")
  .map((line) => line.trim())
  .filter(Boolean)
const { files, packages } = uiGraph()

const wholeApp = changed.flatMap((file) => {
  const reason = wholeAppReason(file, packages)
  return reason ? [`${file} (${reason})`] : []
})
const uiChanges = changed.filter((file) => files.has(file))

const timeLimit =
  wholeApp.length > 0
    ? TIME_LIMITS.at(-1)?.[1]
    : TIME_LIMITS.find(([count]) => uiChanges.length <= count)?.[1]

for (const reason of wholeApp) console.error(`touches every page: ${reason}`)
for (const file of uiChanges) console.error(`touches the UI: ${file}`)
console.log(`ui=${wholeApp.length + uiChanges.length > 0}`)
console.log(`time_limit=${timeLimit}`)
