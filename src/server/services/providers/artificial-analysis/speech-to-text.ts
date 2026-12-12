import { z } from "zod"
import { MetricProvider } from "../metric-provider"
import { describeMetrics, fetchOk, parseRows } from "../utils"
import { parseNameEffort } from "./effort"
import type { MetricReaders, MetricRow, MetricSource, SourcePayload } from "../provider.types"
import { sourceCacheKey } from "#/packages/contracts"

/** The batch board; `/speech-to-text` redirects here. Streaming models have their own page. */
const PAGE = "https://artificialanalysis.ai/speech-to-text/non-streaming"
/** How the page streams its React flight data, one call per script element. */
const FLIGHT_PUSH = "self.__next_f.push("
/** The page's host-model lists: the default selection, and the full list that refers back to it. */
const HOST_MODEL_LISTS = ["defaultSelected", "hostModels"]
/**
 * Labs whose model names start with a word another lab owns, so the lab leads the name as the
 * lab itself writes it: Deepgram's Nova-3 would otherwise be filed under Amazon's Nova.
 */
const LAB_LED_NAMES: ReadonlySet<string> = new Set(["Deepgram"])
/** Model names AA shortens on this board, spelled as its language board and the lab spell them. */
const ALIASES: Record<string, string> = { "Gemini 2.5 Lite": "Gemini 2.5 Flash-Lite" }

const hostModelSchema = z
  .object({
    id: z.string().min(1),
    displayName: z.string().trim().min(1),
    pricePer1kMinutes: z.number().nonnegative().nullish(),
    aaWerIndex: z.number().nonnegative().nullish(),
    host: z.object({ name: z.string().trim().min(1) }),
    model: z.object({
      name: z.string().trim().min(1),
      releaseDate: z.string().nullish(),
      creator: z.object({ name: z.string().trim().min(1) }),
    }),
  })
  .transform((row) => ({
    id: row.id,
    displayName: row.displayName,
    host: row.host.name,
    model: row.model.name,
    creator: row.model.creator.name,
    releaseDate: row.model.releaseDate ?? null,
    pricePer1kMinutes: row.pricePer1kMinutes ?? null,
    wer: row.aaWerIndex ?? null,
  }))
export type SpeechToTextRow = z.output<typeof hostModelSchema>
export type SpeechToTextPayload = SourcePayload<SpeechToTextRow>

/** The flight data as text, each script element read on its own so a bad one can't spill over. */
function flightText(html: string) {
  return html
    .split("</script>")
    .map((script) => {
      const call = script.lastIndexOf(FLIGHT_PUSH)
      const body = call < 0 ? "" : script.slice(call + FLIGHT_PUSH.length).trimEnd()
      if (!body.endsWith(")")) return ""
      try {
        const chunk: unknown = JSON.parse(body.slice(0, -1))
        return Array.isArray(chunk) && typeof chunk[1] === "string" ? chunk[1] : ""
      } catch {
        return ""
      }
    })
    .join("")
}

/** The JSON array or object that opens at `start`, read by matching its brackets. */
function valueAt(text: string, start: number): unknown {
  let depth = 0
  let inString = false
  for (let index = start; index < text.length; index++) {
    const char = text[index]
    if (inString) {
      if (char === "\\") index++
      else if (char === '"') inString = false
    } else if (char === '"') inString = true
    else if (char === "{" || char === "[") depth++
    else if ((char === "}" || char === "]") && --depth === 0)
      return JSON.parse(text.slice(start, index + 1))
  }
  throw new Error("Artificial Analysis page data is cut off")
}

/**
 * Read every host model the speech-to-text page server-renders into its React flight data,
 * without running the site's JavaScript. The full list refers back to the default selection
 * by reference, so both lists are read and their rows joined by id.
 */
export function parseSpeechToTextPage(html: string): SpeechToTextPayload {
  const text = flightText(html)
  const byId = new Map<string, unknown>()
  const unnamed: Array<unknown> = []
  for (const list of HOST_MODEL_LISTS) {
    const at = text.indexOf(`"${list}":[`)
    if (at < 0) throw new Error(`Artificial Analysis speech-to-text ${list} missing`)
    const rows = z.array(z.unknown()).parse(valueAt(text, at + list.length + 3))
    for (const row of rows) {
      // A "$…" string refers back to a row the default selection already holds.
      if (typeof row === "string" && row.startsWith("$")) continue
      const id = row != null && typeof row === "object" ? Reflect.get(row, "id") : null
      if (typeof id !== "string") unnamed.push(row)
      else if (!byId.has(id)) byId.set(id, row)
    }
  }
  return parseRows(
    "Artificial Analysis Speech to Text",
    [...byId.values(), ...unnamed],
    hostModelSchema,
    "id",
  )
}

/**
 * A model's name without AA's trailing ", Creator" or a stated reasoning level, which becomes
 * the run's level: "Gemini 3 Flash (High), Google" is Gemini 3 Flash at high effort.
 */
export function speechToTextModel(model: string, creator: string) {
  const suffix = `, ${creator}`
  const named = model.toLowerCase().endsWith(suffix.toLowerCase())
    ? model.slice(0, -suffix.length)
    : model
  const canonical = ALIASES[named] ?? named
  const led = LAB_LED_NAMES.has(creator) ? `${creator} ${canonical}` : canonical
  const { level } = parseNameEffort(led)
  if (level == null) return { name: led, level: null }
  return { name: led.replace(/\s*\([^()]*\)\s*$/, ""), level }
}

/** A host that isn't the model's own lab, as in "Whisper Large v3" on fal.ai. */
function thirdParty(row: SpeechToTextRow) {
  return !row.host.toLowerCase().startsWith(row.creator.toLowerCase())
}

export class ArtificialAnalysisSpeechToTextProvider
  extends MetricProvider<SpeechToTextRow>
  implements MetricSource<SpeechToTextPayload, SpeechToTextRow>
{
  readonly name = "artificialAnalysisSpeechToText"
  readonly displayName = "AA Speech to Text"
  readonly href = PAGE
  readonly abbreviation = "AA"
  readonly publisher = "Artificial Analysis"
  readonly category = "speech-to-text"
  readonly summary =
    "Word error rate on batch transcription of agent calls, parliament speeches and earnings calls, with each API's price per minute of audio."
  readonly cacheKey = sourceCacheKey("artificialAnalysisSpeechToText:v1")
  readonly refreshWindowMs = 6 * 60 * 60 * 1000
  readonly metrics: MetricReaders<SpeechToTextRow> = {
    score: {
      // AA publishes the error rate as a fraction; accuracy keeps "higher is better" true.
      read: (row) => (row.wer == null ? null : Math.round((1 - row.wer) * 1e6) / 1e4),
      presentation: { label: "Word accuracy (100 − AA-WER)", unit: "%", format: "percent" },
      note: "Artificial Analysis; 100 minus the word error rate, so higher is better",
      describe: (row) => ({
        label: this.displayName,
        detail: `${this.displayName} · ${row.wer == null ? "no" : `${(row.wer * 100).toFixed(2)}%`} AA-WER · ${row.host}`,
      }),
    },
    costPerTask: {
      read: (row) => row.pricePer1kMinutes,
      presentation: { label: "Price per 1,000 minutes", unit: "$/1k min", format: "currency" },
      note: "Artificial Analysis; the host's price to transcribe 1,000 minutes of audio",
      describe: (row) => ({
        label: this.displayName,
        detail: `${this.displayName} · ${row.displayName} on ${row.host}`,
      }),
    },
  }
  toMetricRows(payload: SpeechToTextPayload): Array<MetricRow> {
    const named = payload.rows.map((row) => ({
      row,
      ...speechToTextModel(row.model, row.creator),
    }))
    // A model served by one host twice, as fal.ai serves Whisper and Wizper, is told apart by
    // the host's own name for it.
    const hostCounts = new Map<string, number>()
    for (const { row, name } of named) {
      const key = `${name}\u0000${row.host}`
      hostCounts.set(key, (hostCounts.get(key) ?? 0) + 1)
    }
    return named.map(({ row, name, level }) => {
      const configuration = !thirdParty(row)
        ? null
        : (hostCounts.get(`${name}\u0000${row.host}`) ?? 0) > 1
          ? row.displayName
          : row.host
      return {
        // A name's own parenthetical, as in "Cloud Speech-To-Text (Chirp)", stays out of its id.
        sourceModelId: name.replaceAll(/[()]/g, ""),
        rawId: row.id,
        // A transcription model has one setting unless AA names the multimodal model's effort.
        mode: level == null ? "unknown" : "on",
        level: level ?? "default",
        ...(configuration ? { configuration } : {}),
        metrics: this.readMetrics(row),
        measurements: describeMetrics(this.metrics, row),
        metadata: { name, creator: row.creator, releaseDate: row.releaseDate },
        effortConflict: null,
      }
    })
  }
  async fetchPayload(): Promise<SpeechToTextPayload> {
    return parseSpeechToTextPage(
      await (await fetchOk(this.displayName, PAGE, { timeoutMs: 20_000 })).text(),
    )
  }
}
