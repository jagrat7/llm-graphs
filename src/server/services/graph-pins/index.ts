import { z } from "zod"

import { SourceCache } from "../cache/cache"

const PINS_KEY = "llm-scores:graph-pins:v1"

const pinsSchema = z.record(z.string(), z.array(z.string()))

/** Each graph tab's pinned model ids, for the tabs whose pins were set here rather than in code. */
export type GraphPins = Record<string, ReadonlyArray<string>>

let cache: SourceCache | undefined

async function read(): Promise<GraphPins> {
  cache ??= new SourceCache()
  const parsed = pinsSchema.safeParse(await cache.readShared(PINS_KEY))

  return parsed.success ? parsed.data : {}
}

export const GraphPinsService = {
  read,

  /** Replaces one tab's pins; null hands the tab back to the pins in code. Answers what's stored. */
  async set(tab: string, models: ReadonlyArray<string> | null) {
    const { [tab]: _replaced, ...rest } = await read()
    const pins = models == null ? rest : { ...rest, [tab]: models }
    cache ??= new SourceCache()
    await cache.writeShared(PINS_KEY, pins)

    return read()
  },
}
