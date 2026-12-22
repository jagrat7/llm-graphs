import { readFileSync } from "node:fs"
import { basename, join } from "node:path"

/**
 * Every page route is in `PAGES` in dev/pages.ts, which the Redis check and the load time check
 * open, so a new page can't add Redis traffic per view or load slowly unnoticed. Dev-only pages
 * are listed in `options.skip`.
 */
const pagesInChecks = {
  meta: {
    type: "problem",
    docs: { description: "Require every page route in dev/pages.ts's PAGES" },
    schema: [
      {
        type: "object",
        properties: {
          pagesFile: { type: "string" },
          skip: { type: "array", items: { type: "string" } },
        },
      },
    ],
    messages: {
      missing:
        "The page `{{path}}` isn't in `PAGES` in {{pagesFile}}, so the Redis and load time checks never open it. Add it there.",
    },
  },

  create(context) {
    const { pagesFile = "dev/pages.ts", skip = [] } = context.options[0] ?? {}
    const file = basename(context.filename).replace(/\.tsx$/, "")
    if (file.startsWith("__") || skip.includes(file)) return {}
    const path = file === "index" ? "/" : `/${file.replace(/\.index$/, "").replaceAll(".", "/")}`
    return {
      Program(node) {
        const source = readFileSync(join(context.cwd ?? process.cwd(), pagesFile), "utf8")
        const pages = /const PAGES = \[([\s\S]*?)\]/.exec(source)?.[1] ?? ""
        const listed = [...pages.matchAll(/"([^"]*)"/g)].some(
          ([, page]) => page === path || page.startsWith(`${path}?`),
        )
        if (!listed) context.report({ node, messageId: "missing", data: { path, pagesFile } })
      },
    }
  },
}

export default pagesInChecks
