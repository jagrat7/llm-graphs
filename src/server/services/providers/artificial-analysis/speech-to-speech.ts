import { z } from "zod"

import { env } from "#/env"

import { MetricProvider } from "../metric-provider"
import { describeMetrics, fetchOk, isKnownLevel, normalizeLevel, parseRows } from "../utils"
import type {
  MetricReader,
  MetricReaders,
  MetricRow,
  MetricSource,
  ProviderName,
  SourcePayload,
} from "../provider.types"
import { sourceCacheKey } from "#/packages/contracts"

const API_URL = "https://artificialanalysis.ai/api/v2/media/speech-to-speech/models/free"
const PAGE_URL = "https://artificialanalysis.ai/speech-to-speech"
const REQUEST_TIMEOUT_MS = 20_000

/** One of the scores Artificial Analysis publishes for each speech-to-speech model. */
export type SpeechBenchmark = {
  readonly name: ProviderName
  /** The score's field in AA's speech-to-speech rows, a fraction from 0 to 1. */
  readonly field: "bba_score" | "fdb_score" | "tau_voice_score"
  /** Speech scores rank models on Y; conversational dynamics is its own axis to plot them against. */
  readonly metric: "score" | "conversationalDynamics"
  readonly displayName: string
  readonly abbreviation: string
  /** What the score measures, as AA titles its chart. */
  readonly label: string
  readonly summary: string
}

export const BIG_BENCH_AUDIO: SpeechBenchmark = {
  name: "bigBenchAudio",
  field: "bba_score",
  metric: "score",
  displayName: "Big Bench Audio",
  abbreviation: "BBA",
  label: "Speech reasoning",
  summary:
    "Reasoning questions from Big Bench Hard asked out loud, answered in speech by a voice model.",
}

export const FULL_DUPLEX_BENCH: SpeechBenchmark = {
  name: "fullDuplexBench",
  field: "fdb_score",
  metric: "conversationalDynamics",
  displayName: "Full Duplex Bench",
  abbreviation: "FDB",
  label: "Conversational dynamics",
  summary:
    "How well a voice model handles pauses, turn-taking, interruptions and backchannels in live conversation.",
}

export const TAU_VOICE: SpeechBenchmark = {
  name: "tauVoice",
  field: "tau_voice_score",
  metric: "score",
  displayName: "τ-Voice",
  abbreviation: "τV",
  label: "Agentic performance",
  summary:
    "Customer-service tasks a voice agent completes by talking to a simulated caller and calling tools.",
}

const rowSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1),
  slug: z.string().min(1),
  model_creator: z.object({ name: z.string().min(1) }).nullish(),
  bba_score: z.number().min(0).max(1).nullish(),
  fdb_score: z.number().min(0).max(1).nullish(),
  tau_voice_score: z.number().min(0).max(1).nullish(),
})
export type SpeechToSpeechRow = z.infer<typeof rowSchema>
export type SpeechToSpeechPayload = SourcePayload<SpeechToSpeechRow>

const pageSchema = z.object({ data: z.array(z.unknown()).min(1) })

/** A trailing effort word: "GPT-Realtime-2 High", "Phonic 1 (High)", "… (Mar 2026) - Minimal". */
const TRAILING_LEVEL = /^(.+?)(?:\s+-\s+|\s+\(|\s+)([a-z]+)\)?$/i
/** A last parenthetical that names a variant before its level: "GPT-Live-1 (Sol, low)". */
const VARIANT_AND_LEVEL = /^(.+?)\s+\(([^(),]+),\s*([a-z]+)\)$/i

/** An effort level AA writes into a voice model's name. "Max" names a tier, as in "Eleven Realtime v1 Max". */
function effortWord(word: string) {
  const level = normalizeLevel(word)
  return isKnownLevel(level) && level !== "max" ? level : null
}

/** A word AA writes into a voice model's name when the run thinks before it answers. */
const THINKING = /\b(?:thinking|reasoning)\b/i

function unwrapParentheticals(name: string) {
  return name.replaceAll(/\s*\(([^()]*)\)/g, " $1").trim()
}

/**
 * Splits an AA speech-to-speech row into its model and the effort it ran at. The level is
 * peeled off the name and the slug together, so "GPT-Realtime-2 Minimal" and "… High" share
 * one model's effort curve. A row without one runs at its only setting, which reasons when its
 * name says Thinking and is otherwise not stated either way.
 */
export function speechModel(row: Pick<SpeechToSpeechRow, "name" | "slug">) {
  const variant = VARIANT_AND_LEVEL.exec(row.name)
  const trailing = TRAILING_LEVEL.exec(row.name)
  const named =
    variant && effortWord(variant[3])
      ? { name: `${variant[1]} ${variant[2].trim()}`, level: effortWord(variant[3]) }
      : trailing
        ? { name: trailing[1], level: effortWord(trailing[2]) }
        : null
  const slugStatesLevel = named?.level != null && row.slug.endsWith(`-${named.level}`)
  if (named?.level == null || !slugStatesLevel) {
    return {
      name: unwrapParentheticals(row.name),
      sourceModelId: row.slug,
      mode: THINKING.test(row.name) ? "on" : "unknown",
      level: "default",
    } as const
  }

  return {
    name: unwrapParentheticals(named.name),
    sourceModelId: row.slug.slice(0, -`-${named.level}`.length),
    mode: "on",
    level: named.level,
  } as const
}

async function fetchSpeechToSpeech(): Promise<SpeechToSpeechPayload> {
  if (!env.AA_API_KEY) throw new Error("AA_API_KEY is not configured")

  const response = await fetchOk("Artificial Analysis speech to speech", API_URL, {
    timeoutMs: REQUEST_TIMEOUT_MS,
    headers: { "x-api-key": env.AA_API_KEY },
  })
  return parseRows(
    "Artificial Analysis speech to speech",
    pageSchema.parse(await response.json()).data,
    rowSchema,
    "slug",
  )
}

const SHARE_WINDOW_MS = 60_000
let shared: { startedAt: number; payload: Promise<SpeechToSpeechPayload> } | null = null

/**
 * One AA response carries all three scores, so the benchmarks refreshing together share one
 * request rather than spending AA's rate limit three times. A failed request isn't kept.
 */
function sharedPayload() {
  const now = Date.now()
  if (shared && now - shared.startedAt < SHARE_WINDOW_MS) return shared.payload
  const payload = fetchSpeechToSpeech()
  const entry = { startedAt: now, payload }
  shared = entry
  payload.catch(() => {
    if (shared === entry) shared = null
  })
  return payload
}

export class ArtificialAnalysisSpeechProvider
  extends MetricProvider<SpeechToSpeechRow>
  implements MetricSource<SpeechToSpeechPayload, SpeechToSpeechRow>
{
  readonly name: ProviderName
  readonly displayName: string
  readonly href = PAGE_URL
  readonly abbreviation: string
  readonly publisher = "Artificial Analysis"
  readonly category = "speech-to-speech"
  readonly summary: string
  readonly cacheKey: string
  readonly refreshWindowMs = 6 * 60 * 60 * 1000
  readonly metrics: MetricReaders<SpeechToSpeechRow>

  constructor(private readonly benchmark: SpeechBenchmark) {
    super()
    this.name = benchmark.name
    this.displayName = benchmark.displayName
    this.abbreviation = benchmark.abbreviation
    this.summary = benchmark.summary
    this.cacheKey = sourceCacheKey(`artificialAnalysisSpeech:${benchmark.field}:v1`)
    const reader: MetricReader<SpeechToSpeechRow> = {
      read: (row) => this.value(row),
      presentation: { label: benchmark.label, unit: "%", format: "percent" },
      note: `Artificial Analysis ${benchmark.displayName}`,
      describe: () => ({
        label: this.displayName,
        detail: `Artificial Analysis · ${benchmark.label}`,
      }),
    }
    this.metrics = { [benchmark.metric]: reader }
  }

  private value(row: SpeechToSpeechRow) {
    const value = row[this.benchmark.field]
    return value == null ? null : Math.round(value * 1000) / 10
  }

  /** Only the models this benchmark scored: AA lists every voice model on each row. */
  toMetricRows(payload: SpeechToSpeechPayload): Array<MetricRow> {
    return payload.rows
      .filter((row) => row[this.benchmark.field] != null)
      .map((row) => {
        const { name, ...effort } = speechModel(row)
        return {
          ...effort,
          rawId: row.slug,
          metrics: this.readMetrics(row),
          measurements: describeMetrics(this.metrics, row),
          metadata: { name, creator: row.model_creator?.name ?? null, releaseDate: null },
          effortConflict: null,
        }
      })
  }

  fetchPayload(): Promise<SpeechToSpeechPayload> {
    return sharedPayload()
  }
}
