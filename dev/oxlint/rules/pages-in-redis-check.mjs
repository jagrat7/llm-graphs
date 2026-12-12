import { readFileSync } from "node:fs"
import { basename, join } from "node:path"

/**
 * Every page route is loaded by the Redis check (`PAGES` in dev/redis-check/run.ts), so a new
 * page can't add Redis traffic per view unnoticed. Dev-only pages are listed in `options.skip`.
 */
const pagesInRedisCheck = {
  meta: {
    type: "problem",
    docs: { description: "Require every page route in dev/redis-check/run.ts's PAGES" },
    schema: [
      {
        type: "object",
        properties: {
          runFile: { type: "string" },
          skip: { type: "array", items: { type: "string" } },
        },
      },
    ],
    messages: {
      missing:
        "The page `{{path}}` isn't in `PAGES` in {{runFile}}, so the Redis check never loads it. Add it there.",
    },
  },

  create(context) {
    const { runFile = "dev/redis-check/run.ts", skip = [] } = context.options[0] ?? {}
    const file = basename(context.filename).replace(/\.tsx$/, "")
    if (file.startsWith("__") || skip.includes(file)) return {}
    const path = file === "index" ? "/" : `/${file.replace(/\.index$/, "").replaceAll(".", "/")}`
    return {
      Program(node) {
        const run = readFileSync(join(context.cwd ?? process.cwd(), runFile), "utf8")
        const pages = /const PAGES = \[([\s\S]*?)\]/.exec(run)?.[1] ?? ""
        const listed = [...pages.matchAll(/"([^"]*)"/g)].some(
          ([, page]) => page === path || page.startsWith(`${path}?`),
        )
        if (!listed) context.report({ node, messageId: "missing", data: { path, runFile } })
      },
    }
  },
}

export default pagesInRedisCheck
