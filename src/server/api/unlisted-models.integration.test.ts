import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { afterAll, beforeEach, expect, it, vi } from "vitest"
import { z } from "zod"

import { SOURCE_STAMPS_KEY } from "#/packages/contracts"

import { MemoryStore, SourceCache, useSourceCache } from "../services/cache/cache"
import { posts } from "../services/db/schema"
import { useTestDatabase } from "../services/db/test-database"
import { fixtures } from "../services/model-aggregator/fixture-inputs"
import { ProvidersService } from "../services/providers"
import { fetch, network, openRouterModel, xStatus } from "../services/x-posts/test-network"
import { forgetView } from "../services/x-posts/view"
import { parsePost } from "../services/x-posts/x-posts"
import { handleMcp } from "./mcp"
import { snapshot } from "./models"
import { examples, refreshExamples, taggedPosts } from "./x-posts"

// Without Start's compiler a server function can't run in a test, so each one runs its handler,
// as it does on the server.
vi.mock("@tanstack/react-start", async (original) => ({
  ...(await original<typeof import("@tanstack/react-start")>()),
  createServerFn: () => ({ handler: <Handler>(handler: Handler) => handler }),
}))

const payloads = [
  ...Object.values(ProvidersService.metricSources).map((source) => ({
    key: source.cacheKey,
    value: fixtures[source.name],
  })),
  { key: ProvidersService.catalog.cacheKey, value: fixtures.modelsDev },
]
/** The earliest fixture's fetch time, so no copy is stale and only OpenRouter's is fetched. */
const start = Math.min(...payloads.map(({ value }) => Date.parse(value.fetchedAt)))
const [FIRST, SECOND] = ["2059000000000000201", "2059000000000000202"]

let db: Awaited<ReturnType<typeof useTestDatabase>>["db"]

beforeEach(async () => {
  const store = new MemoryStore()
  for (const { key, value } of payloads) {
    await store.setWithHashField(key, value, SOURCE_STAMPS_KEY, key, value.fetchedAt)
  }
  useSourceCache(new SourceCache(store, () => start))
  forgetView()
  ;({ db } = await useTestDatabase())
  network.reset()
  vi.stubGlobal("fetch", fetch)
  for (const id of [FIRST, SECOND]) network.x.set(id, xStatus(id))
})

afterAll(() => {
  vi.unstubAllGlobals()
  useSourceCache(undefined)
})

const toolAnswer = z.object({ content: z.tuple([z.object({ text: z.string() })]) })
const listedModels = z.array(
  z.object({
    id: z.string(),
    name: z.string(),
    vendor: z.string().nullable(),
    makes: z.string().nullable(),
    listedAt: z.string().optional(),
  }),
)

async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const transport = new StreamableHTTPClientTransport(new URL("http://localhost/api/mcp"), {
    fetch: (input, init) => handleMcp(new Request(input, init)),
  })
  const client = new Client({ name: "test", version: "1.0.0" })
  await client.connect(transport)
  const result = await client.callTool({ name, arguments: args })
  await client.close()
  return JSON.parse(toolAnswer.parse(result).content[0].text)
}

const videoModels = async () => listedModels.parse(await call("list_models", { makes: "video" }))

async function page() {
  const payload = await examples()
  if (payload == null) throw new Error("No examples")
  return payload
}

it("takes posts for a model only OpenRouter lists, and shows it with its vendor and no readings", async () => {
  network.openRouter.push(
    openRouterModel("meta/muse-film-9", "Meta: Muse Film 9", ["video"], "2026-12-16"),
    openRouterModel("meta/muse-film-9:batch", "Meta: Muse Film 9 (batch)", ["video"], "2026-12-16"),
    openRouterModel("google/lyria-9", "Google: Lyria 9", ["text", "audio"], "2026-12-16"),
    openRouterModel("google/veo-3.1", "Google: Veo 3.1", ["video"], "2026-12-16"),
    openRouterModel("acme/tts-9", "Acme: TTS-9", ["speech"], "2026-12-16"),
  )
  const added = await vi.waitFor(async () => {
    const found = (await videoModels()).filter((model) => model.listedAt != null)
    expect(found).not.toEqual([])
    return found
  })
  expect(added).toEqual([
    {
      id: "muse-film-9",
      name: "Muse Film 9",
      vendor: "meta",
      makes: "video",
      listedAt: "2026-12-16",
    },
  ])

  const voices = listedModels.parse(await call("list_models", { makes: "text-to-speech" }))
  expect(voices.filter((model) => model.listedAt != null)).toMatchObject([
    { id: "acme-tts-9", name: "Acme TTS-9", vendor: "acme" },
  ])

  await call("submit_posts", { model: "muse-film-9", posts: [FIRST], from: "user" })

  const { groups, models, order } = await page()
  expect(groups).toMatchObject([{ category: "video", models: ["muse-film-9"], posts: [FIRST] }])
  expect(order.map((post) => post.id)).toEqual([FIRST])
  expect(models).toMatchObject([
    { id: "muse-film-9", name: "Muse Film 9", vendor: "meta", best: {} },
  ])
})

const kept = (id: string, model: string, modelName: string) => ({
  id,
  source: "x",
  url: `https://x.com/maker/status/${id}`,
  authorKey: "maker",
  model,
  modelName,
  category: "video",
  alt: "",
  pOutput: 1,
  score: 2,
  foundAt: "2026-12-16T00:00:00.000Z",
  content: parsePost({ status: xStatus(id) }),
})

it("moves posts kept before a board listed their model to the board's id, in the page and the MCP, and leaves dated builds' alone", async () => {
  const builds = ["1216", "(1217)", "12-16", "2026-12-16"].map((date, index) => ({
    post: `205900000000000021${index}`,
    model: `happy-horse-1-1-${date.replace(/[()]/g, "")}`,
    name: `Happy Horse 1.1 ${date}`,
  }))
  for (const { post } of builds) network.x.set(post, xStatus(post))
  await db
    .insert(posts)
    .values([
      kept(FIRST, "happyhorse-1-1", "HappyHorse (1.1)"),
      kept(SECOND, "happy-horse-1-1", "Happy Horse 1.1"),
      ...builds.map(({ post, model, name }) => kept(post, model, name)),
    ])

  expect(await refreshExamples("all")).toMatchObject({ refiled: 1, failed: 0 })
  expect(await refreshExamples("all")).toMatchObject({ refiled: 0 })

  const { groups, models } = await page()
  expect(models.map((model) => model.id).toSorted()).toEqual(
    ["happy-horse-1-1", ...builds.map(({ model }) => model)].toSorted(),
  )
  const moved = groups.find((group) => group.models[0] === "happy-horse-1-1")
  expect(moved?.posts.toSorted()).toEqual([FIRST, SECOND])
  expect(await call("list_posts", { model: "happy-horse-1-1" })).toMatchObject({ total: 2 })
})

it("keeps the posts' tag until a post changes, so a browser downloads them only then", async () => {
  await db.insert(posts).values([kept(FIRST, "happy-horse-1-1", "Happy Horse 1.1")])
  await refreshExamples("all")
  const before = await taggedPosts()
  expect(before?.posts.map((post) => post.id)).toEqual([FIRST])
  expect((await taggedPosts())?.tag).toBe(before?.tag)

  network.x.set(FIRST, xStatus(FIRST, { likes: 123_456 }))
  await refreshExamples("all")
  const after = await taggedPosts()
  expect(after?.posts).toMatchObject([{ id: FIRST, likes: 123_456 }])
  expect(after?.tag).not.toBe(before?.tag)
})

it("doesn't list a model again when several of the app's entries share its name", async () => {
  const names = (await snapshot()).entries.map((entry) => entry.name)
  const shared = names.find((name, index) => names.indexOf(name) !== index)
  if (!shared) throw new Error("No two fixture entries share a name")
  network.openRouter.push(
    openRouterModel("lab/shared", `Lab: ${shared}`, ["text"], "2026-12-16"),
    openRouterModel("lab/new-9", "Lab: Brand New 9", ["text"], "2026-12-16"),
  )
  await vi.waitFor(async () => {
    const after = listedModels.parse(await call("list_models", { withinDays: 3650 }))
    expect(after.filter((model) => model.listedAt).map((model) => model.name)).toEqual([
      "Brand New 9",
    ])
  })
})
