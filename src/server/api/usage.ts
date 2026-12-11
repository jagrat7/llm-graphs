import { createServerFn } from "@tanstack/react-start"

import { UsageService } from "../services/usage"
import { snapshot } from "./models"

/** Every usage board, its models matched to the app's, for the Usage page. */
export const view = createServerFn({ method: "GET" }).handler(async () => {
  const { entries, logos } = await snapshot()
  return UsageService.view({ catalog: { entries, logos } })
})
