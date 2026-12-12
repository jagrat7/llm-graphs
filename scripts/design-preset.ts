// Writes what the shadcn CLI says about this project's setup, for the design page: the choices
// shadcn/create offers, and the preset code that stands for them. Run it after changing
// components.json or the theme:
//
//   bun scripts/design-preset.ts
//
// CI runs it with --check, which fails when components.json or the theme changed since the file
// was written. Set the paths below for the project.

import { execSync } from "node:child_process"
import { createHash } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const root = join(import.meta.dirname, "..")
/** The folder components.json is in, and the file to write, both from the repo root. */
const SHADCN_DIR = "."
const OUT = "src/ui/design/shadcn-preset.gen.json"
/** The stylesheet whose theme blocks the preset describes. */
const CSS = "src/ui/styles.css"
const THEME_BLOCKS = [":root {", ".dark {", "@theme inline {"]

/** Each theme block's first occurrence, braces and all. */
function themeBlocks(css: string) {
  return THEME_BLOCKS.map((head) => {
    const start = css.indexOf(head)
    if (start === -1) return ""
    let depth = 0
    for (let at = start + head.length - 1; at < css.length; at++) {
      if (css[at] === "{") depth++
      if (css[at] === "}" && --depth === 0) return css.slice(start, at + 1)
    }
    return css.slice(start)
  })
}

/** A hash of what the preset is worked out from, so a stale file shows without the network. */
const inputs = createHash("sha256")
  .update(readFileSync(join(root, SHADCN_DIR, "components.json"), "utf8"))
  .update(themeBlocks(readFileSync(join(root, CSS), "utf8")).join("\n"))
  .digest("hex")
  .slice(0, 16)

if (process.argv.includes("--check")) {
  const written = JSON.parse(readFileSync(join(root, OUT), "utf8")).inputs
  if (written !== inputs) {
    console.error(
      `${OUT} is stale: components.json or the theme in ${CSS} changed. Run bun scripts/design-preset.ts and commit it.`,
    )
    process.exit(1)
  }
  console.log(`${OUT} is up to date`)
  process.exit(0)
}

const info = JSON.parse(
  execSync("bun x shadcn@latest info --json", { cwd: join(root, SHADCN_DIR), encoding: "utf8" }),
)

writeFileSync(
  join(root, OUT),
  `${JSON.stringify(
    {
      // The component library: base (Base UI), radix or aria.
      base: info.config?.base,
      code: info.preset?.code,
      values: info.preset?.values,
      // Choices this project makes that shadcn/create has no option for (its own theme, fonts
      // or radius). For these, `values` holds the preset's stand-in, not what the project uses.
      fallbacks: info.preset?.fallbacks,
      inputs,
    },
    null,
    2,
  )}\n`,
)
console.log(`Wrote ${OUT}: --preset ${info.preset?.code ?? "(none)"}`)
