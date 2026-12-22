/**
 * Says whether a change can affect how the server uses Redis, so CI skips the Redis check when it
 * can't. Reads changed paths (one per line) on stdin and prints `redis=true|false`, in the form
 * `$GITHUB_OUTPUT` takes, with the reasons on stderr.
 *
 * A change touches Redis when it changes a file that uses the cache, directly or through other
 * files by value imports: services, the API, and the routes and queries that decide what a page
 * view asks the server for. On the server, so does any file those import, such as a source whose
 * refresh window sets how often Redis is read, or the contracts. Type-only imports don't count,
 * and neither do components, which ask the server only through those queries. The check's own
 * setup, the build and the packages always count.
 */
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"

import ts from "typescript"

const ROOT = resolve(import.meta.dirname, "../..")
const CACHE = "src/server/services/cache/cache.ts"

/** Files that shape how the server reaches Redis, or the check itself, whatever in them changed. */
const ALWAYS = [
  "dev/redis-check/",
  "dev/pages.ts",
  "dev/serve-build.ts",
  ".github/workflows/redis-check.yml",
  "compose.yaml",
  "vite.config.ts",
  "package.json",
  "bun.lock",
]

/** Rendered from queries, so a change here can't change what the server reads. */
const NEVER = ["src/ui/components/", "src/ui/design/"]

const SOURCE = /\.(tsx?|jsx?)$/
const TEST = /\.test\.[jt]sx?$/
const EXTENSIONS = ["", ".ts", ".tsx", ".js", ".jsx", "/index.ts", "/index.tsx"]

/** The local modules a file imports for their values, leaving out type-only imports. */
function valueImports(file: string): string[] {
  const code = readFileSync(join(ROOT, file), "utf8")
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, false)
  const found: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause
      const typeOnly =
        clause != null &&
        (clause.isTypeOnly ||
          (clause.name == null &&
            clause.namedBindings != null &&
            ts.isNamedImports(clause.namedBindings) &&
            clause.namedBindings.elements.length > 0 &&
            clause.namedBindings.elements.every((element) => element.isTypeOnly)))
      if (!typeOnly) found.push(node.moduleSpecifier.text)
    } else if (
      ts.isExportDeclaration(node) &&
      !node.isTypeOnly &&
      node.moduleSpecifier != null &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      found.push(node.moduleSpecifier.text)
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] != null &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      found.push(node.arguments[0].text)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found.flatMap((specifier) => {
    const target = resolveImport(file, specifier)
    return target ? [target] : []
  })
}

function resolveImport(from: string, specifier: string): string | null {
  if (!specifier.startsWith(".") && !specifier.startsWith("#/") && !specifier.startsWith("@/")) {
    return null
  }
  const base =
    specifier.startsWith("#/") || specifier.startsWith("@/")
      ? join(ROOT, "src", specifier.slice(2))
      : resolve(ROOT, dirname(from), specifier)
  for (const extension of EXTENSIONS) {
    const candidate = relative(ROOT, base + extension)
    if (sources.has(candidate)) return candidate
  }
  return null
}

const sources = new Set(
  readdirSync(join(ROOT, "src"), { recursive: true, encoding: "utf8" })
    .map((file) => join("src", file))
    .filter((file) => SOURCE.test(file) && !TEST.test(file)),
)

const imports = new Map([...sources].map((file) => [file, valueImports(file)]))
const importers = new Map<string, Array<string>>()
for (const [file, targets] of imports) {
  for (const target of targets) importers.set(target, [...(importers.get(target) ?? []), file])
}

/** Every file reachable from `start` along `edges`. */
function reach(start: string, edges: ReadonlyMap<string, ReadonlyArray<string>>) {
  const seen = new Set<string>()
  const queue = [start]
  while (queue.length > 0) {
    const file = queue.pop()
    if (file === undefined || seen.has(file)) continue
    seen.add(file)
    queue.push(...(edges.get(file) ?? []))
  }
  return seen
}

// The cache's users, and on the server everything they run: a pure helper there can still set how
// often they read, as a source's refresh window does. In the browser only the cache's users count,
// the routes and queries that call the server.
const users = reach(CACHE, importers)
const joined = new Set([
  ...users,
  ...[...users]
    .flatMap((file) => [...reach(file, imports)])
    .filter((file) => !file.startsWith("src/ui/")),
])

const changed = readFileSync(0, "utf8")
  .split("\n")
  .map((line) => line.trim())
  .filter(Boolean)

const reasons = changed.flatMap((file) => {
  if (ALWAYS.some((path) => (path.endsWith("/") ? file.startsWith(path) : file === path))) {
    return [`${file} (shapes how the server reaches Redis, or the check)`]
  }
  if (NEVER.some((path) => file.startsWith(path))) return []
  return joined.has(file) ? [`${file} (runs with the cache)`] : []
})

for (const reason of reasons) console.error(`touches Redis: ${reason}`)
if (reasons.length === 0) console.error("touches nothing that reaches Redis")
console.log(`redis=${reasons.length > 0}`)
