import { createServerFn } from "@tanstack/react-start"

import { snapshot } from "./models"
import { ProvidersService } from "../services/providers"

/** Display names, which sources offer each metric, and axis notes. Includes the editions served by this snapshot. */
export const info = createServerFn({ method: "GET" }).handler(async () =>
  ProvidersService.info((await snapshot()).editions),
)
