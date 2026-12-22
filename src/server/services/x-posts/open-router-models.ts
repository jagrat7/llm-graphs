import { z } from "zod"

import { OPENROUTER_MODELS_KEY, SECOND_MS } from "#/packages/contracts"

import type { SourceDefinition, SourcePayload } from "../providers"
import { fetchOk, parseRows } from "../providers/utils"
import { modelName } from "../usage/open-router/open-router"

const MODELS_URL = "https://openrouter.ai/api/v1/models?output_modalities=all"

const MAKES = {
  video: "video",
  image: "image",
  speech: "text-to-speech",
  transcription: "speech-to-text",
} as const

type Made = (typeof MAKES)[keyof typeof MAKES]

export type OpenRouterModel = {
  /** `maker/model`, as OpenRouter has it. */
  id: string
  name: string
  maker: string
  /** The day OpenRouter first listed it, which can trail its release by days. */
  listedAt: string
  /** Null for a model that only writes. */
  makes: Made | null
}

const modelSchema = z.object({
  id: z.string().regex(/^[^/]+\/.+$/, "expected maker/model"),
  name: z.string().trim().min(1),
  created: z.number().int().positive(),
  architecture: z.object({ output_modalities: z.array(z.string()) }),
})

/** What a model makes that the examples have a category for, or undefined, as for music. */
function makesOf(outputs: ReadonlyArray<string>): Made | null | undefined {
  for (const output of ["video", "image", "speech", "transcription"] as const) {
    if (outputs.includes(output)) return MAKES[output]
  }
  return outputs.every((output) => output === "text") ? null : undefined
}

/** "Inworld: TTS-2" is "Inworld TTS-2" here: without its maker, the name says only what it does. */
const GENERIC_NAME = /^(?:tts|stt|asr|speech|voice|transcribe)\b/i

function nameOf(listed: string) {
  const name = modelName(listed)
  return GENERIC_NAME.test(name) ? modelName(listed.replace(/^([^:]+): /, "$1 ")) : name
}

export function parseOpenRouterModels(raw: unknown): SourcePayload<OpenRouterModel> {
  const { data } = z.object({ data: z.array(z.unknown()) }).parse(raw)
  const { rows, dropped } = parseRows("OpenRouter", data, modelSchema, "id")
  return {
    dropped,
    rows: rows.flatMap(({ id, name, created, architecture }) => {
      // `~maker/x-latest` and `maker/x:free` are other ways to call a model it also lists alone.
      if (id.startsWith("~") || id.includes(":") || id.startsWith("openrouter/")) return []
      const makes = makesOf(architecture.output_modalities)
      if (makes === undefined) return []
      const listedAt = new Date(created * SECOND_MS).toISOString().slice(0, 10)
      return [{ id, name: nameOf(name), maker: id.split("/")[0], listedAt, makes }]
    }),
  }
}

/** Every model OpenRouter lists. It has most models the day they launch, before any board does. */
export class OpenRouterModels implements SourceDefinition<SourcePayload<OpenRouterModel>> {
  readonly name = "openRouterModels"
  readonly cacheKey = OPENROUTER_MODELS_KEY
  readonly refreshWindowMs = 6 * 60 * 60 * SECOND_MS
  /** The examples page reads it, and shows without it until the first copy lands. */
  readonly fillsInBackground = true

  async fetchPayload() {
    const response = await fetchOk("OpenRouter", MODELS_URL, { timeoutMs: 20 * SECOND_MS })
    return parseOpenRouterModels(await response.json())
  }
}
