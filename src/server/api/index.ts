import * as graphs from "./graphs"
import * as models from "./models"
import * as providers from "./providers"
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
  xPosts: {
    examples: xPosts.examples,
  },
}

export type ModelSnapshot = Awaited<ReturnType<typeof api.models.snapshot>>
export type SnapshotIndex = Awaited<ReturnType<typeof api.models.snapshotIndex>>
export type ProvidersInfo = Awaited<ReturnType<typeof api.providers.info>>
export type ModelExamples = NonNullable<Awaited<ReturnType<typeof api.xPosts.examples>>>
export type ExamplePost = ModelExamples["posts"][number]
export type XPost = Exclude<ExamplePost, { source: "hn" }>
export type HnPost = Extract<ExamplePost, { source: "hn" }>
export type GraphPins = Awaited<ReturnType<typeof api.graphs.pins>>
export type ProviderName = keyof ProvidersInfo["displayNames"]
export type MetricKey = keyof ProvidersInfo["metricProviders"]
export type ReasoningMode = ModelSnapshot["variants"][ProviderName][number]["mode"]
