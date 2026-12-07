import { createServerFn } from "@tanstack/react-start"

import { GraphPinsService } from "../services/graph-pins"

/** The graph tabs whose pinned models were set through the MCP, which override the code's. */
export const pins = createServerFn({ method: "GET" }).handler(() => GraphPinsService.read())
