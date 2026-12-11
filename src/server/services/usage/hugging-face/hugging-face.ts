import { z } from "zod"

import { DAY_MS, HUGGING_FACE_USAGE_KEY } from "#/packages/contracts"

import { fetchOk, parseRows } from "../../providers/utils"
import type { UsageBoard, UsageCategory, UsageSource } from "../usage.types"
import { baseModelsOf, mergeRepos, type HuggingFaceRepo } from "./merge"

const API_URL = "https://huggingface.co/api/models"
const REQUEST_TIMEOUT_MS = 15_000
const REQUESTS_AT_ONCE = 4
const REPOS_PER_REQUEST = 100
const ROWS_PER_BOARD = 100
const DOWNLOAD_DAYS = 30

/** The labs whose own repos make the all-models board. */
export const HUGGING_FACE_ORGS = [
  "deepseek-ai",
  "Qwen",
  "meta-llama",
  "mistralai",
  "google",
  "moonshotai",
  "zai-org",
  "MiniMaxAI",
  "openai",
  "microsoft",
  "nvidia",
  "ibm-granite",
  "allenai",
  "CohereLabs",
  "XiaomiMiMo",
  "baidu",
  "ByteDance-Seed",
  "stepfun-ai",
  "inclusionAI",
  "LiquidAI",
  "tencent",
  "Tencent-Hunyuan",
  "black-forest-labs",
  "stabilityai",
  "Lightricks",
  "Wan-AI",
  "arcee-ai",
  "NousResearch",
  "SakanaAI",
  "openbmb",
  "upstage",
  "sarvamai",
  "BAAI",
  "perplexity-ai",
  "swiss-ai",
  "EssentialAI",
  "Trendyol",
  "PaddlePaddle",
  "ai21labs",
  "baichuan-inc",
  "lightonai",
  "meituan-longcat",
  "canopylabs",
  "RekaAI",
  "aisingapore",
  "xai-org",
]

/** Hugging Face's `pipeline_tag` for each category's board. */
export const HUGGING_FACE_PIPELINES: ReadonlyArray<readonly [string, UsageCategory]> = [
  ["text-to-image", "image"],
  ["text-to-video", "video"],
  ["text-to-speech", "text-to-speech"],
  ["automatic-speech-recognition", "speech-to-text"],
]

export type HuggingFacePayload = {
  /** The day the repos were fetched, which their 30-day downloads end on. */
  fetchedOn: string
  labs: Array<HuggingFaceRepo>
  categories: Partial<Record<UsageCategory, Array<HuggingFaceRepo>>>
}

/**
 * The kinds of model the page is about: ones that generate text, images, video or speech. A lab's
 * embedding, classification and detection models, which libraries download in bulk, stay off its
 * board. A repo with no kind given is kept, as copies often leave it out.
 */
export const GENERATIVE_PIPELINES: ReadonlySet<string> = new Set([
  "text-generation",
  "text2text-generation",
  "image-text-to-text",
  "video-text-to-text",
  "audio-text-to-text",
  "any-to-any",
  "image-to-text",
  "visual-question-answering",
  "text-to-image",
  "image-to-image",
  "text-to-video",
  "image-to-video",
  "text-to-speech",
  "text-to-audio",
  "automatic-speech-recognition",
  "audio-to-audio",
  "translation",
  "summarization",
])

export function isGenerative(pipeline: string | undefined) {
  return pipeline == null || GENERATIVE_PIPELINES.has(pipeline)
}

const NOUS_MIRROR = /^NousResearch\/(?:Meta-Llama-|Llama-|CodeLlama-)/i

const repoSchema = z
  .object({
    id: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
    downloads: z.int().nonnegative(),
    tags: z.array(z.string()).default([]),
    pipeline_tag: z.string().optional(),
  })
  .transform(
    ({ id, downloads, tags, pipeline_tag }): HuggingFaceRepo => ({
      id,
      downloads,
      bases: baseModelsOf(tags),
      ...(pipeline_tag == null ? {} : { pipeline: pipeline_tag }),
    }),
  )

/** The repos with downloads in one response, without the rows that don't parse. */
export function parseRepos(
  label: string,
  value: unknown,
  keep: (repo: HuggingFaceRepo) => boolean = () => true,
) {
  const { rows } = parseRows(label, z.array(z.unknown()).parse(value), repoSchema, "id")
  return rows.filter((repo) => repo.downloads > 0 && keep(repo))
}

async function fetchRepos(label: string, filter: Record<string, string>) {
  const query = new URLSearchParams({
    ...filter,
    sort: "downloads",
    direction: "-1",
    limit: String(REPOS_PER_REQUEST),
  })
  query.append("expand[]", "downloads")
  query.append("expand[]", "tags")
  query.append("expand[]", "pipeline_tag")
  const response = await fetchOk(`Hugging Face (${label})`, `${API_URL}?${query}`, {
    timeoutMs: REQUEST_TIMEOUT_MS,
  })
  return response.json()
}

async function inBatches<TItem, TResult>(
  items: ReadonlyArray<TItem>,
  run: (item: TItem) => Promise<TResult>,
) {
  const settled: Array<PromiseSettledResult<TResult>> = []
  for (let start = 0; start < items.length; start += REQUESTS_AT_ONCE) {
    const batch = items.slice(start, start + REQUESTS_AT_ONCE)
    settled.push(...(await Promise.allSettled(batch.map(run))))
  }
  return settled
}

function board(
  repos: Array<HuggingFaceRepo>,
  category: UsageCategory | null,
  fetchedOn: string,
): UsageBoard {
  const from = new Date(Date.parse(fetchedOn) - (DOWNLOAD_DAYS - 1) * DAY_MS)
  return {
    source: "huggingFace",
    kind: "api",
    category,
    unit: "downloads",
    cadence: null,
    days: [],
    window: { from: from.toISOString().slice(0, 10), to: fetchedOn },
    asOf: fetchedOn,
    rows: mergeRepos(repos)
      .slice(0, ROWS_PER_BOARD)
      .map(({ id, downloads }) => ({
        id,
        name: id.slice(id.indexOf("/") + 1),
        maker: id.slice(0, id.indexOf("/")),
        value: downloads,
      })),
  }
}

export class HuggingFaceUsage implements UsageSource<HuggingFacePayload> {
  readonly name = "huggingFace"
  readonly displayName = "Hugging Face"
  readonly href = "https://huggingface.co/models?sort=downloads"
  readonly kind = "api"
  readonly cacheKey = HUGGING_FACE_USAGE_KEY
  readonly refreshWindowMs = DAY_MS

  attribution() {
    return "Hugging Face, downloads in the last 30 days"
  }

  async fetchPayload(): Promise<HuggingFacePayload> {
    const fetchedOn = new Date().toISOString().slice(0, 10)

    const orgs = await inBatches(HUGGING_FACE_ORGS, async (org) => {
      const prefix = `${org.toLowerCase()}/`
      return parseRepos(
        org,
        await fetchRepos(org, { author: org }),
        ({ id, pipeline }) =>
          id.toLowerCase().startsWith(prefix) && !NOUS_MIRROR.test(id) && isGenerative(pipeline),
      )
    })
    const failed = orgs.filter((result) => result.status === "rejected").length
    if (failed > HUGGING_FACE_ORGS.length / 2) {
      throw new Error(
        `Hugging Face could not refresh ${failed} of ${HUGGING_FACE_ORGS.length} organizations`,
      )
    }

    const pipelines = await inBatches(HUGGING_FACE_PIPELINES, async ([tag]) =>
      parseRepos(tag, await fetchRepos(tag, { pipeline_tag: tag })),
    )
    const categories: HuggingFacePayload["categories"] = {}
    for (const [index, result] of pipelines.entries()) {
      if (result.status === "rejected") throw result.reason
      categories[HUGGING_FACE_PIPELINES[index][1]] = result.value
    }

    return {
      fetchedOn,
      labs: orgs.flatMap((result) => (result.status === "fulfilled" ? result.value : [])),
      categories,
    }
  }

  boards({ fetchedOn, labs, categories }: HuggingFacePayload): Array<UsageBoard> {
    return [
      board(labs, null, fetchedOn),
      ...HUGGING_FACE_PIPELINES.flatMap(([, category]) => {
        const repos = categories[category]
        return repos?.length ? [board(repos, category, fetchedOn)] : []
      }),
    ]
  }
}
