/**
 * Says whether a change can affect the UI Bombadil explores, so CI skips Bombadil when it can't.
 * Reads changed paths (one per line) on stdin and prints `true` or `false`.
 *
 * A change touches the UI when it changes a file the UI imports, directly or through other
 * files, or a file that shapes every page without being imported: the build config, the
 * dependencies, `public/`, Nitro's middleware, or Bombadil's own setup.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import ts from "typescript"

const ROOT = resolve(import.meta.dirname, "../..")

const ALWAYS = [
  "public/",
  "src/server/middleware/",
  "dev/bombadil/",
  ".github/workflows/bombadil.yml",
  "package.json",
  "bun.lock",
  "vite.config.ts",
  "tsconfig.json",
  "tsr.config.json",
  "components.json",
]

const SOURCE = /\.(tsx?|jsx?|css)$/
const TEST = /\.test\.[jt]sx?$/
const EXTENSIONS = ["", ".ts", ".tsx", ".js", ".jsx", "/index.ts", "/index.tsx"]

function specifiers(file: string): string[] {
  const code = readFileSync(join(ROOT, file), "utf8")
  if (file.endsWith(".css")) {
    return [...code.matchAll(/@import\s+(?:url\()?["']([^"']+)["']/g)].map(
      (match) => match[1] ?? "",
    )
  }
  return ts.preProcessFile(code, true, true).importedFiles.map((entry) => entry.fileName)
}

function resolveImport(from: string, specifier: string): string | null {
  let base: string
  if (specifier.startsWith("#/") || specifier.startsWith("@/")) {
    base = join(ROOT, "src", specifier.slice(2))
  } else if (specifier.startsWith(".")) {
    base = resolve(ROOT, dirname(from), specifier)
  } else {
    return null
  }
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

function uiFiles(): Set<string> {
  const files = readdirSync(join(ROOT, "src/ui"), { recursive: true, encoding: "utf8" })
    .map((file) => join("src/ui", file))
    .filter((file) => SOURCE.test(file) && !TEST.test(file))
  const skip = unreachableServerRoutes(files)
  const seen = new Set<string>()
  const queue = files.filter((file) => !skip.has(file))
  while (queue.length > 0) {
    const file = queue.pop()
    if (file === undefined) break
    if (seen.has(file) || skip.has(file)) continue
    seen.add(file)
    for (const specifier of specifiers(file)) {
      const target = resolveImport(file, specifier)
      if (target && SOURCE.test(target) && !seen.has(target)) queue.push(target)
    }
  }
  return seen
}

const changed = readFileSync(0, "utf8")
  .split("\n")
  .map((line) => line.trim())
  .filter(Boolean)
const ui = uiFiles()
const reasons = changed.filter(
  (file) =>
    ui.has(file) ||
    ALWAYS.some((path) => (path.endsWith("/") ? file.startsWith(path) : file === path)),
)

for (const file of reasons) console.error(`touches the UI: ${file}`)
console.log(reasons.length > 0 ? "true" : "false")
