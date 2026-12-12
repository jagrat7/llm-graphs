import { existsSync, readdirSync } from "node:fs"
import { dirname, join } from "node:path"

/**
 * Every shadcn component in src/ui/components/ui/ has a demo on the design page. The components
 * folder isn't linted, so this runs on the file that globs it, src/ui/design/sources.ts.
 */
function components(dir, prefix = "") {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return components(join(dir, entry.name), `${prefix}${entry.name}/`)
    return entry.name.endsWith(".tsx") ? [`${prefix}${entry.name.slice(0, -".tsx".length)}`] : []
  })
}

const uiComponentsHaveDemos = {
  meta: {
    type: "problem",
    docs: {
      description: "Require a design page demo for every component in src/ui/components/ui/",
    },
    schema: [],
    messages: {
      missing:
        "`src/ui/components/ui/{{name}}.tsx` has no demo. Add `src/ui/design/demos/{{demo}}.demo.tsx`; the other demos there show the shape.",
    },
  },

  create(context) {
    return {
      Program(node) {
        const design = dirname(context.filename)
        const ui = join(design, "../components/ui")
        if (!existsSync(ui)) return
        for (const name of components(ui)) {
          const demo = name.split("/").at(-1)
          if (existsSync(join(design, "demos", `${demo}.demo.tsx`))) continue
          context.report({ node, messageId: "missing", data: { name, demo } })
        }
      },
    }
  },
}

export default uiComponentsHaveDemos
