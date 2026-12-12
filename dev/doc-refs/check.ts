// Fails when a doc names a file or a code symbol that no longer exists, so prose can't quietly
// drift from the code it points at. Run by `bun run check` and CI.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"

const ROOT = join(import.meta.dirname, "../..")
const DOCS = ["AGENTS.md", "CONTEXT.md", "docs"]
const CODE = ["src", "dev", "scripts", "vite.config.ts", "package.json", ".github"]
const SKIP = new Set(["node_modules", ".output", "images", "launch-video-remotion"])

function files(path: string, keep: (file: string) => boolean): Array<string> {
  if (!existsSync(path)) return []
  if (!statSync(path).isDirectory()) return keep(path) ? [path] : []
  return readdirSync(path).flatMap((name) => (SKIP.has(name) ? [] : files(join(path, name), keep)))
}

const docs = DOCS.flatMap((path) => files(join(ROOT, path), (file) => file.endsWith(".md")))
const code = CODE.flatMap((path) =>
  files(join(ROOT, path), (file) => /\.(m?[jt]sx?|json|ya?ml|sh)$/.test(file)),
)
  .map((file) => readFileSync(file, "utf8"))
  .join("\n")

/** A backticked path into the repo, such as `src/ui/styles.css` or `dev/oxlint/`. */
const PATH = /^(?:\.{0,2}\/)?(?:src|dev|scripts|docs|public|\.github)\/[\w./[\]$-]*$/
/** A backticked code name: camelCase, PascalCase or UPPER_SNAKE, at least one case change or underscore. */
const SYMBOL =
  /^(?:[a-z]+(?:[A-Z][a-z0-9]*)+|[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)+|[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)$/

const problems: Array<string> = []
for (const doc of docs) {
  const dir = join(doc, "..")
  const text = readFileSync(doc, "utf8")
  for (const [, ref] of text.matchAll(/`([^`\n]+)`/g)) {
    const name = ref.replace(/\(.*\)$/, "").replace(/:\d+$/, "")
    if (PATH.test(name)) {
      const target = name.startsWith(".") ? join(dir, name) : join(ROOT, name)
      if (!existsSync(target.replace(/[/]$/, "")))
        problems.push(`${relative(ROOT, doc)}: \`${ref}\` doesn't exist`)
    } else if (SYMBOL.test(name) && !new RegExp(`\\b${name}\\b`).test(code)) {
      problems.push(`${relative(ROOT, doc)}: \`${ref}\` isn't in the code`)
    }
  }
}

if (problems.length > 0) {
  console.error(`Docs name things the code no longer has:\n${problems.join("\n")}`)
  process.exit(1)
}
console.log(`${docs.length} docs: every file and symbol they name exists`)
