import * as graphs from "./graphs"
import * as models from "./models"
import * as providers from "./providers"
import * as usage from "./usage"
import * as xPosts from "./x-posts"

/** Every server function the UI calls, grouped by what it serves. */
export const api = {
  graphs: {
    pins: graphs.pins,
  },
  models: {
    snapshot: models.snapshot,
    snapshotIndex: models.snapshotIndex,
    diagnostics: models.diagnostics,
  },
  providers: {
    info: providers.info,
  },
  usage: {
    index: usage.index,
    board: usage.board,
  },
  xPosts: {
    examples: xPosts.examples,
    taggedPosts: xPosts.taggedPosts,
  },
}

export type BenchmarkReport = Awaited<ReturnType<typeof models.benchmarkActivity>>
export type ModelSnapshot = Awaited<ReturnType<typeof api.models.snapshot>>
export type SnapshotIndex = Awaited<ReturnType<typeof api.models.snapshotIndex>>
export type ProvidersInfo = Awaited<ReturnType<typeof api.providers.info>>
export type ModelExamples = NonNullable<Awaited<ReturnType<typeof api.xPosts.examples>>>
export type ExamplePost = NonNullable<
  Awaited<ReturnType<typeof api.xPosts.taggedPosts>>
>["posts"][number]
export type XPost = Exclude<ExamplePost, { source: "hn" }>
export type HnPost = Extract<ExamplePost, { source: "hn" }>
export type GraphPins = Awaited<ReturnType<typeof api.graphs.pins>>
export type ProviderName = keyof ProvidersInfo["displayNames"]
export type MetricKey = keyof ProvidersInfo["metricProviders"]
export type ReasoningMode = ModelSnapshot["variants"][ProviderName][number]["mode"]
export type UsageIndex = Awaited<ReturnType<typeof api.usage.index>>
export type {
  RankedBoard,
  RankedRow,
  UsageBoardKey,
  UsageCategory,
  UsageChange,
  UsageModel,
  UsageSourceInfo,
  UsageSourceName,
  UsageUnit,
} from "../services/usage"
