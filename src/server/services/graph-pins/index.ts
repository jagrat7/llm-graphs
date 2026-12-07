import { z } from "zod"

import { SourceCache } from "../cache/cache"

/** One field per graph tab, so changing one tab's pins never rewrites another's. */
const PINS_KEY = "llm-scores:graph-pins:v1"

const tabPinsSchema = z.array(z.string())

/** Each graph tab's pinned model ids, for the tabs whose pins were set here rather than in code. */
export type GraphPins = Record<string, ReadonlyArray<string>>

let cache: SourceCache | undefined

function sharedCache() {
  cache ??= new SourceCache()
  return cache
}

/** A tab whose pins this build can't read keeps the pins in code; the other tabs are unaffected. */
function parseTabPins(raw: unknown) {
  const value = typeof raw === "string" ? safeJson(raw) : raw
  const parsed = tabPinsSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

async function read(): Promise<GraphPins> {
  const stored = (await sharedCache().readSharedHash(PINS_KEY)) ?? {}

  return Object.fromEntries(
    Object.entries(stored).flatMap(([tab, raw]) => {
      const pins = parseTabPins(raw)
      return pins == null ? [] : [[tab, pins]]
    }),
  )
}

export const GraphPinsService = {
  read,

  /** Replaces one tab's pins; null hands the tab back to the pins in code. Answers what's stored. */
  async set(tab: string, models: ReadonlyArray<string> | null) {
    await sharedCache().writeSharedHashField(
      PINS_KEY,
      tab,
      models == null ? null : JSON.stringify(models),
    )

    return read()
  },
}
