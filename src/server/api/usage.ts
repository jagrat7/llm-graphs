import { createServerFn } from "@tanstack/react-start"

import { UsageService, type UsageBoardKey } from "../services/usage"
import { snapshot } from "./models"

async function catalog() {
  const { entries, logos } = await snapshot()
  return { entries, logos }
}

/** Every usage board by name, its models matched to the app's, for the Usage page. */
export const index = createServerFn({ method: "GET" }).handler(async () =>
  UsageService.index({ catalog: await catalog() }),
)

/** One of those boards with its rows. A key no board has answers null. */
export const board = createServerFn({ method: "GET" })
  .validator((key: UsageBoardKey) => key)
  .handler(async ({ data: key }) => UsageService.board({ catalog: await catalog(), key }))
