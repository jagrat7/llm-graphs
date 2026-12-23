import { createHash } from "node:crypto"
import { readdirSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

const API = "src/server/api"
const API_DIRECTORY = fileURLToPath(new URL(`../../${API}`, import.meta.url))

/** TanStack Start names a server function in its URL by this hash of its file and export. */
const serverFunctions = new Map(
  readdirSync(API_DIRECTORY).flatMap((file) =>
    [
      ...readFileSync(`${API_DIRECTORY}/${file}`, "utf8").matchAll(
        /export const (\w+) = createServerFn\(/g,
      ),
    ].map(([, name]) => {
      const id = `${API}/${file}--${name}_createServerFn_handler`
      return [
        createHash("sha256").update(id).digest("hex"),
        `the server's \`${name}\` in \`${API}/${file}\``,
      ] as const
    }),
  ),
)

export function requestName(path: string) {
  return serverFunctions.get(path.replace("/_serverFn/", "")) ?? `\`${path}\``
}
