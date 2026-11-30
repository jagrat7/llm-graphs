import { z } from "zod"

import { env } from "#/env"

import { designArenaModel } from "../design-arena/design-arena"
import { MetricProvider } from "../metric-provider"
import { describeMetrics, fetchOk, parseRows } from "../utils"
import type {
  MetricReaders,
  MetricRow,
  MetricSource,
  ProviderName,
  SourceCategory,
  SourcePayload,
} from "../provider.types"

/** One of Artificial Analysis's media arenas, read the same way whatever its models make. */
export type ArtificialAnalysisArena = {
  readonly name: ProviderName
  /** The arena's slug in AA's API and site paths: "text-to-image", "text-to-video". */
  readonly arena: string
  readonly displayName: string
  readonly category: SourceCategory
  /** What its models make, for the score's note: "image", "video". */
  readonly unit: string
  readonly summary: string
  /**
   * The arena publishes ratings only, so cost and time per generation come from this source,
   * which measures the same subject. Left out, the arena has no chart of rating against cost.
   */
  readonly taskCostsFrom?: ProviderName
}

export const AA_TEXT_TO_IMAGE: ArtificialAnalysisArena = {
  name: "artificialAnalysisImage",
  arena: "text-to-image",
  displayName: "Artificial Analysis Image Arena",
  category: "image",
  unit: "image",
  summary:
    "Ratings from blind votes in Artificial Analysis's arena, where people pick the better of two images made from the same prompt.",
  taskCostsFrom: "designArena",
}

export const AA_TEXT_TO_VIDEO: ArtificialAnalysisArena = {
  name: "artificialAnalysisVideo",
  arena: "text-to-video",
  displayName: "Artificial Analysis Video Arena",
  category: "video",
  unit: "video",
  summary:
    "Ratings from blind votes in Artificial Analysis's arena, where people pick the better of two videos made from the same text prompt.",
  taskCostsFrom: "designArenaVideo",
}

/** AA's lab names, where they differ from the names other sources give the same lab. */
const CREATORS: Record<string, string> = {
  KlingAI: "Kling",
  "Pika Art": "Pika",
  "Luma Labs": "Luma AI",
  Bytedance: "ByteDance",
  "Alibaba-ATH": "Alibaba",
  SpaceXAI: "xAI",
  "Microsoft AI": "Microsoft",
}
const TRAILING_INSTRUCT = /^(.+?)[\s-]+instruct$/i
const BRACKET = /\(([^()]+)\)$/
/** Inference hosts AA names as a model's creator, though they didn't make it. */
const HOSTS = new Set(["Fal"])

const rowSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().trim().min(1),
    slug: z.string().min(1),
    model_creator: z.object({ name: z.string().min(1) }).nullish(),
    elo: z.number().positive(),
    ci_95: z.number().nonnegative().nullish(),
  })
  .transform((row) => ({
    id: row.id,
    name: row.name,
    slug: row.slug,
    creator: row.model_creator?.name ?? null,
    elo: row.elo,
    ci95: row.ci_95 ?? null,
  }))
export type ArtificialAnalysisArenaRow = z.infer<typeof rowSchema>
export type ArtificialAnalysisArenaPayload = SourcePayload<ArtificialAnalysisArenaRow>

export function parseArtificialAnalysisArena(body: unknown): ArtificialAnalysisArenaPayload {
  const { data } = z.object({ data: z.array(z.unknown()) }).parse(body)
  return parseRows("Artificial Analysis arena", data, rowSchema, "id")
}

/**
 * A media model's name and setting. "Instruct" names a separate image-editing model here, not
 * a chat model's non-reasoning mode, and model matching drops the word, so it becomes a setting:
 * "HunyuanImage 3.0 Instruct" is HunyuanImage 3.0 (instruct).
 */
function arenaModel(displayName: string) {
  const { name, configuration } = designArenaModel(displayName)
  const instruct = TRAILING_INSTRUCT.exec(name)
  if (!instruct) return { name, configuration }
  return {
    name: instruct[1],
    configuration: [configuration, "instruct"].filter(Boolean).join(", "),
  }
}

function creator(name: string | null) {
  if (!name || HOSTS.has(name)) return null
  return CREATORS[name] ?? name
}

export class ArtificialAnalysisArenaProvider
  extends MetricProvider<ArtificialAnalysisArenaRow>
  implements MetricSource<ArtificialAnalysisArenaPayload, ArtificialAnalysisArenaRow>
{
  readonly name: ProviderName
  readonly displayName: string
  readonly href: string
  readonly abbreviation = "AA"
  readonly publisher = "Artificial Analysis"
  readonly category: SourceCategory
  readonly summary: string
  readonly taskCostsFrom?: ProviderName
  readonly cacheKey: string
  readonly refreshWindowMs = 6 * 60 * 60 * 1000
  readonly metrics: MetricReaders<ArtificialAnalysisArenaRow>

  constructor(private readonly arena: ArtificialAnalysisArena) {
    super()
    this.name = arena.name
    this.displayName = arena.displayName
    this.href = `https://artificialanalysis.ai/${arena.arena}/arena`
    this.category = arena.category
    this.summary = arena.summary
    if (arena.taskCostsFrom) this.taskCostsFrom = arena.taskCostsFrom
    this.cacheKey = `llm-scores:source:artificial-analysis:${arena.arena}:v1`
    this.metrics = {
      score: {
        read: (row) => row.elo,
        presentation: { label: "Preference rating", unit: "points", format: "number" },
        note: `Artificial Analysis ${arena.unit} arena; blind human preference, not pass rate`,
        describe: (row) => ({
          label: this.displayName,
          // AA publishes the rating's 95% confidence half-width.
          ...(row.ci95 ? { interval: { low: row.elo - row.ci95, high: row.elo + row.ci95 } } : {}),
        }),
      },
    }
  }
  toMetricRows(payload: ArtificialAnalysisArenaPayload): Array<MetricRow> {
    const parsed = payload.rows.map((row) => ({ row, ...arenaModel(row.name) }))
    const runs = new Map<string, number>()
    for (const { name, configuration } of parsed) {
      const key = `${name}\u0000${configuration ?? ""}`
      runs.set(key, (runs.get(key) ?? 0) + 1)
    }
    return parsed.map(({ row, name, configuration: parsedConfiguration }) => {
      // A bracket the parser drops, such as "(Tencent Cloud)", becomes the run's setting when
      // the same model is also listed without it, so the two runs stay apart.
      const clashes = (runs.get(`${name}\u0000${parsedConfiguration ?? ""}`) ?? 0) > 1
      const dropped = clashes && parsedConfiguration == null ? BRACKET.exec(row.name)?.[1] : null
      const configuration = dropped ?? parsedConfiguration
      return {
        sourceModelId: name,
        rawId: row.slug,
        // Media models don't reason and have one setting, so there's no effort to tag.
        mode: "off",
        level: "default",
        ...(configuration ? { configuration } : {}),
        metrics: this.readMetrics(row),
        measurements: describeMetrics(this.metrics, row),
        metadata: { name, creator: creator(row.creator), releaseDate: null },
        effortConflict: null,
      }
    })
  }
  async fetchPayload(): Promise<ArtificialAnalysisArenaPayload> {
    if (!env.AA_API_KEY) throw new Error("AA_API_KEY is not configured")
    const response = await fetchOk(
      this.displayName,
      `https://artificialanalysis.ai/api/v2/media/${this.arena.arena}/models/free`,
      { timeoutMs: 20_000, headers: { "x-api-key": env.AA_API_KEY } },
    )
    return parseArtificialAnalysisArena(await response.json())
  }
}
