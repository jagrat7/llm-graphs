import { z } from "zod"
import { selectEdition } from "../editions"
import { MetricProvider } from "../metric-provider"
import type {
  Edition,
  EditionState,
  MetricReaders,
  MetricRow,
  MetricSource,
  SourcePayload,
} from "../provider.types"
import {
  describeMetrics,
  fetchOk,
  isKnownLevel,
  normalizeLevel,
  parseRows,
  readMetrics,
  reasoningFromEffort,
} from "../utils"
import { sourceCacheKey } from "#/packages/contracts"

/** The edition old links name. Its table measured single-run completion over 657 tasks. */
const ORIGINAL = "1.0.6"
/** The first 1.5 reading: pass^5 over 100 reviewed tasks, a different measure from 1.0. */
const CURRENT = "1.5.3"
const SERIES = "1.5."
const TRIALS = 5
const ORIGINAL_HARNESS = "API, 50-step limit"
const CURRENT_HARNESS = `API, ${TRIALS} runs per task`
const PAGE_URL = "https://zapier.com/benchmarks"
/** The edition system swaps the original version in this name for the edition it serves. */
const DISPLAY_NAME = `AutomationBench ${ORIGINAL}`
const rowSchema = z.object({
  rank: z.number().int().positive(),
  label: z.string().min(1),
  score: z.number().finite().min(0).max(100),
  cost: z.number().finite().nonnegative().nullable(),
  costNote: z.string().nullable(),
})
export type AutomationBenchRow = z.infer<typeof rowSchema>
export type AutomationBenchPayload = SourcePayload<AutomationBenchRow>

/** The publisher's footnote marks, which follow a label or a cost. */
const MARKS = /[*†‡§]+$/

function configuration(published: string) {
  const label = published.replace(MARKS, "")
  const suffix = /\s*\(([^()]*)\)$/.exec(label)
  const setting = suffix?.[1] ?? ""
  const last = setting.split(",").at(-1)?.trim() ?? ""
  const effort = normalizeLevel(last)
  const known = isKnownLevel(effort) || effort === "none" || effort === "betweentools"
  const model = known || /fallback/i.test(setting) ? label.slice(0, suffix?.index).trim() : label
  const policy = known ? setting.split(",").slice(0, -1).join(",").trim() : setting
  // An explicitly mixed-model fallback must not borrow the primary model's token pricing.
  const modelId = /with .+ fallback/i.test(policy) ? `${model} ${policy}` : model
  const { mode, level } = reasoningFromEffort(known ? effort : null)
  return {
    model,
    sourceModelId: modelId.toLowerCase().replaceAll(/[\s.]+/g, "-"),
    mode,
    level: level === "betweentools" ? "between tools" : level,
    // "Between tools" is already the level, so only a fallback policy sets one run of a
    // model apart from another.
    policy,
    known,
  }
}

function percent(cell: string | undefined) {
  return /^\d+(?:\.\d+)?%$/.test(cell ?? "") ? Number(cell?.slice(0, -1)) : Number.NaN
}

function costCell(label: string | undefined, cost: string | undefined) {
  const numericCost = /^\$([\d,]+(?:\.\d+)?)([*†‡]*)$/.exec(cost ?? "")
  const excludedFallback = /with .+ fallback/i.test(label ?? "")
  const deployment = cost?.includes("†")
  return {
    cost:
      numericCost && !excludedFallback && !deployment
        ? Number(numericCost[1]?.replaceAll(",", ""))
        : null,
    costNote: excludedFallback
      ? "Published cost excludes Opus fallback spending; task cost unavailable"
      : deployment
        ? "Dedicated deployment cost; comparable API task cost unavailable"
        : cost?.includes("*")
          ? "Standard list pricing; promotional discounts not applied"
          : cost?.includes("‡")
            ? "Fireworks cached-token pricing"
            : numericCost
              ? null
              : "Task cost not reported",
  }
}

const CELL = "`([^`]*)`"
const ORIGINAL_ROW = `\\[(\\d+),${CELL},${CELL},${CELL}\\]`
// pass@1, pass^5, pass@5, cost, Mastery, then tool calls, which the board may leave out.
const CURRENT_ROW = `\\[(\\d+),${CELL},${CELL},${CELL},${CELL},${CELL},(?:${CELL}|null),(?:[\\d.]+|null)\\]`
const table = (row: string) => `\\[(${row}(?:,${row})*)\\]`

/** The 1.0 table: rank, label, strict pass rate, cost. Gone from the module is not an error. */
function readOriginal(script: string): AutomationBenchPayload | null {
  const found = new RegExp(
    `=\`(\\d+\\.\\d+\\.\\d+)\`,(?:\\w+=\\d+,)?\\w+=${table(ORIGINAL_ROW)}`,
  ).exec(script)
  if (found?.[1] !== ORIGINAL) return null
  const rows = Array.from(
    (found[2] ?? "").matchAll(new RegExp(ORIGINAL_ROW, "g")),
    ([, rank, label, score, cost]) => ({
      rank: Number(rank),
      label,
      score: percent(score),
      ...costCell(label, cost),
    }),
  )
  return parseRows("AutomationBench", rows, rowSchema, "label")
}

/**
 * The 1.5 table, which ranks on pass^5 (a task counts only when all five runs solve it), then
 * Mastery, then pass@1. Only pass^5 is read as the score: it is the board's headline.
 */
function readCurrent(script: string) {
  const found = new RegExp(
    `=\`(\\d+\\.\\d+\\.\\d+)\`,\\w+=(\\d+),\\w+=(\\d+),(?:\\w+=\\{[^{}]*\\},)?\\w+=${table(CURRENT_ROW)}`,
  ).exec(script)
  if (!found || Number(found[3]) !== TRIALS)
    throw new Error("AutomationBench version or leaderboard schema changed")
  const rows = Array.from(
    (found[4] ?? "").matchAll(new RegExp(CURRENT_ROW, "g")),
    ([, rank, label, , passHat, , cost]) => ({
      rank: Number(rank),
      label,
      score: percent(passHat),
      ...costCell(label, cost),
    }),
  )
  return {
    published: { version: found[1] ?? "" } satisfies Edition,
    latest: parseRows("AutomationBench", rows, rowSchema, "label"),
  }
}

/** Parse only the leaderboard's literal tuples; never execute first-party page JavaScript. */
export function parseAutomationModule(script: string) {
  return { ...readCurrent(script), original: readOriginal(script) }
}

function readers(
  harness: string,
  score: Pick<NonNullable<MetricReaders<AutomationBenchRow>["score"]>, "presentation" | "note">,
  costNote: string,
): MetricReaders<AutomationBenchRow> {
  const describe = (row: AutomationBenchRow) => ({
    label: DISPLAY_NAME,
    detail: [
      harness,
      configuration(row.label).policy,
      row.costNote,
      row.label.endsWith("§") ? "Initial launch-version results" : null,
    ]
      .filter(Boolean)
      .join("; "),
  })
  return {
    score: { ...score, read: (row) => row.score, describe },
    costPerTask: { read: (row) => row.cost, note: costNote, describe },
  }
}

const CURRENT_METRICS = readers(
  CURRENT_HARNESS,
  {
    presentation: { label: `pass^${TRIALS} reliability`, unit: "%", format: "percent" },
    note: `${DISPLAY_NAME}; pass^${TRIALS}, tasks solved on all ${TRIALS} runs, native percent`,
  },
  `${DISPLAY_NAME}; reported cost / task at cached API list pricing`,
)

const ORIGINAL_METRICS = readers(
  ORIGINAL_HARNESS,
  {
    presentation: { label: "Workflow completion", unit: "%", format: "percent" },
    note: `${DISPLAY_NAME}; strict workflow completion, native percent`,
  },
  `${DISPLAY_NAME}; reported cost / task, same effort and fallback policy`,
)

function creatorOf(model: string) {
  return /^Claude\b/i.test(model)
    ? "Anthropic"
    : /^GPT\b/i.test(model)
      ? "OpenAI"
      : /^Gemini|^Gemma/i.test(model)
        ? "Google"
        : /^Kimi\b/i.test(model)
          ? "Moonshot AI"
          : /^GLM\b/i.test(model)
            ? "Z.AI"
            : /^Muse\b/i.test(model)
              ? "Meta"
              : /^Qwen\b/i.test(model)
                ? "Alibaba"
                : /^Minimax\b/i.test(model)
                  ? "MiniMax"
                  : /^DeepSeek\b/i.test(model)
                    ? "DeepSeek"
                    : null
}

function metricRows(
  rows: Array<AutomationBenchRow>,
  metrics: MetricReaders<AutomationBenchRow>,
  harness: string,
): Array<MetricRow> {
  return rows.map((row) => {
    const run = configuration(row.label)
    return {
      sourceModelId: run.sourceModelId,
      rawId: row.label,
      harness,
      mode: run.mode,
      level: run.level,
      ...(run.policy ? { configuration: run.policy } : {}),
      ...(!run.known ? { configurationKnown: false as const } : {}),
      metrics: readMetrics(metrics, row),
      measurements: describeMetrics(metrics, row),
      metadata: {
        name: /with .+ fallback/i.test(row.label) ? row.label.replace(MARKS, "") : run.model,
        creator: creatorOf(run.model),
        releaseDate: null,
      },
      effortConflict: null,
    }
  })
}

export class AutomationBenchProvider
  extends MetricProvider<AutomationBenchRow>
  implements MetricSource<AutomationBenchPayload, AutomationBenchRow>
{
  readonly name = "automationBench"
  readonly displayName = DISPLAY_NAME
  readonly href = PAGE_URL
  readonly abbreviation = "AB"
  readonly publisher = "Zapier"
  readonly category = "agents"
  readonly summary =
    "Business workflows completed through app APIs, graded on the final state of each environment."
  // v2: the payload holds the 1.5 board, with 1.0.6 as its archive.
  readonly cacheKey = sourceCacheKey(`automationBench:${ORIGINAL}:v2`)
  readonly refreshWindowMs = 60 * 60 * 1000
  readonly tracksEditions = true
  readonly metrics = CURRENT_METRICS
  readonly editionMetrics: Partial<Record<string, MetricReaders<AutomationBenchRow>>> = {
    [ORIGINAL]: ORIGINAL_METRICS,
  }

  toMetricRows(payload: AutomationBenchPayload): Array<MetricRow> {
    return metricRows(payload.rows, this.metrics, CURRENT_HARNESS)
  }

  /**
   * The 1.0.6 table measured something else, so it is the archive rather than an older reading
   * of the same series. Zapier still publishes it; when it stops, the stored archive stays.
   */
  readModule(script: string, previous?: AutomationBenchPayload): AutomationBenchPayload {
    const { published, latest, original } = parseAutomationModule(script)
    const kept = previous?.editions?.current.version.startsWith(SERIES)
      ? previous.editions
      : undefined
    const archive = original
      ? {
          version: ORIGINAL,
          rows: metricRows(original.rows, ORIGINAL_METRICS, ORIGINAL_HARNESS),
        }
      : kept?.archives.find((edition) => edition.version === ORIGINAL)
    if (!archive) throw new Error("AutomationBench 1.0.6 table not found")
    const editions: EditionState = {
      original: ORIGINAL,
      current:
        kept?.current ?? (published.version.startsWith(SERIES) ? published : { version: CURRENT }),
      archives: [
        archive,
        ...(kept?.archives.filter((edition) => edition.version !== ORIGINAL) ?? []),
      ],
      ...(kept?.candidate ? { candidate: kept.candidate } : {}),
    }
    const served = { ...(kept && previous ? previous : latest), editions }
    if (!published.version.startsWith(SERIES)) {
      if (!kept) throw new Error(`AutomationBench ${published.version} needs an adapter change`)
      return {
        ...served,
        editions: { ...editions, candidate: { ...published, reason: "adapter" } },
      }
    }
    return selectEdition(this, { version: CURRENT }, served, published, latest)
  }

  async fetchPayload(previous?: AutomationBenchPayload): Promise<AutomationBenchPayload> {
    const options = { timeoutMs: 20_000 }
    const html = await (await fetchOk(this.displayName, PAGE_URL, options)).text()
    const main =
      /<script[^>]+src="(https:\/\/framerusercontent\.com\/sites\/[^"\s]+\/script_main\.[^"\s]+\.mjs)"/.exec(
        html,
      )?.[1]
    if (!main) throw new Error("AutomationBench page module not found")
    const index = await (await fetchOk(this.displayName, main, options)).text()
    const path = /import\(`([^`]+)`\)\),path:`\/benchmarks`/.exec(index)?.[1]
    if (!path) throw new Error("AutomationBench route module not found")
    const route = new URL(path, main)
    if (route.origin !== new URL(main).origin)
      throw new Error("AutomationBench route changed origin")
    return this.readModule(
      await (await fetchOk(this.displayName, route.href, options)).text(),
      previous,
    )
  }
}
