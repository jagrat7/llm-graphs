import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { fc, it } from "@fast-check/vitest"
import { afterAll, beforeAll, describe, expect, vi } from "vitest"
import { z } from "zod"

import { CATEGORY_GRAPHS, type CategoryGraph } from "#/ui/lib/category-graphs"
import { categoryGraphModels } from "#/ui/lib/graph-state"
import { SOURCE_STAMPS_KEY } from "#/packages/contracts"

import { MemoryStore, SourceCache, useSourceCache } from "../services/cache/cache"
import { fixtures } from "../services/model-aggregator/fixture-inputs"

import { ProvidersService } from "../services/providers"
import { handleMcp } from "./mcp"
import { snapshot } from "./models"

// Without Start's compiler a server function can't run in a test, so each one runs its handler,
// as it does on the server.
vi.mock("@tanstack/react-start", async (original) => ({
  ...(await original<typeof import("@tanstack/react-start")>()),
  createServerFn: () => ({ handler: <Handler>(handler: Handler) => handler }),
}))

async function connect() {
  const transport = new StreamableHTTPClientTransport(new URL("http://localhost/api/mcp"), {
    fetch: (input, init) => handleMcp(new Request(input, init)),
  })
  const client = new Client({ name: "test", version: "1.0.0" })
  await client.connect(transport)
  return client
}

const toolAnswer = z.object({ content: z.tuple([z.object({ text: z.string() })]) })
const text = (result: unknown) => toolAnswer.parse(result).content[0].text

const payloads = [
  ...Object.values(ProvidersService.metricSources).map((source) => ({
    key: source.cacheKey,
    value: fixtures[source.name],
  })),
  { key: ProvidersService.catalog.cacheKey, value: fixtures.modelsDev },
]
/** The earliest fixture's fetch time, so no copy is stale and nothing reaches for the network. */
const start = Math.min(...payloads.map(({ value }) => Date.parse(value.fetchedAt)))

beforeAll(async () => {
  vi.stubGlobal("fetch", async () => Response.error())
  const store = new MemoryStore()
  for (const { key, value } of payloads) {
    await store.setWithHashField(key, value, SOURCE_STAMPS_KEY, key, value.fetchedAt)
  }
  useSourceCache(new SourceCache(store, () => start))
})

afterAll(() => {
  vi.unstubAllGlobals()
  useSourceCache(undefined)
})

describe("examples MCP", () => {
  it("serves a real client without leaving a stream open", async () => {
    const calls: Array<{ method: string; status: number }> = []
    const transport = new StreamableHTTPClientTransport(new URL("http://localhost/api/mcp"), {
      fetch: async (input, init) => {
        const response = await handleMcp(new Request(input, init))
        calls.push({ method: init?.method ?? "GET", status: response.status })
        return response
      },
    })
    const client = new Client({ name: "test", version: "1.0.0" })

    await client.connect(transport)
    const { tools } = await client.listTools()
    await expect.poll(() => calls.find((call) => call.method === "GET")).toBeDefined()
    await client.close()

    expect(tools.map((tool) => tool.name)).toContain("submit_posts")
    expect(calls.filter((call) => call.method === "GET")).toEqual([{ method: "GET", status: 405 }])
  })
})

describe("submit_posts", () => {
  it("asks who found the links and turns down a call that doesn't say", async () => {
    const client = await connect()
    const { tools } = await client.listTools()
    const unsaid = await client.callTool({
      name: "submit_posts",
      arguments: { model: "veo-3-1", posts: ["https://x.com/i/status/2059000000000000001"] },
    })
    await client.close()

    const submitPosts = tools.find((tool) => tool.name === "submit_posts")
    expect(submitPosts?.inputSchema.properties?.from).toMatchObject({ enum: ["user", "agent"] })
    expect(unsaid.isError).toBe(true)
    expect(text(unsaid)).toContain("Say who found the links")
  })
})

describe("refresh_sources", () => {
  it("refreshes the named sources and refuses a name no source has", async () => {
    const client = await connect()
    const refreshed = await client.callTool({
      name: "refresh_sources",
      arguments: { sources: ["modelsDev", "designArena"] },
    })
    const unknown = await client.callTool({
      name: "refresh_sources",
      arguments: { sources: ["notASource"] },
    })
    await client.close()

    // The network is down here, so each source keeps its last copy and reports no fetch time.
    expect(JSON.parse(text(refreshed)).refreshed).toEqual(
      expect.arrayContaining([
        { source: "modelsDev", fetchedAt: null },
        { source: "designArena", fetchedAt: null },
      ]),
    )
    expect(unknown.isError).toBe(true)
  })
})

const tabPinsSchema = z.object({
  tab: z.string(),
  from: z.enum(["code", "pin_models"]),
  pins: z.array(z.object({ id: z.string() })),
})
const listed = async (client: Client, tab: string) =>
  z
    .array(tabPinsSchema)
    .parse(JSON.parse(text(await client.callTool({ name: "list_pins" }))))
    .find((each) => each.tab === tab)

const drawn = new Map<string, Set<string>>()
async function drawnBy(graph: CategoryGraph) {
  if (!drawn.has(graph.key)) {
    const models = await snapshot()
    // The tool reads the editions the snapshot serves, so a tab draws its current edition.
    drawn.set(graph.key, categoryGraphModels(graph, ProvidersService.info(models.editions), models))
  }
  return drawn.get(graph.key) ?? new Set()
}

describe("graph pins", () => {
  it("names each pinned model as the tab draws it", async () => {
    const client = await connect()
    await client.callTool({
      name: "pin_models",
      arguments: { tab: "video", models: ["seedance-2-0"] },
    })
    const video = JSON.parse(text(await client.callTool({ name: "list_pins" }))).find(
      (tab: { tab: string }) => tab.tab === "video",
    )
    await client.close()

    expect(video).toEqual({
      tab: "video",
      label: "Video",
      from: "pin_models",
      pins: [{ id: "seedance-2-0", name: "Seedance 2.0" }],
    })
  })

  it.prop(
    [
      fc.constantFrom<CategoryGraph>(...CATEGORY_GRAPHS),
      fc.option(
        fc.array(
          fc.record({
            own: fc.oneof(
              { arbitrary: fc.constant(true), weight: 5 },
              { arbitrary: fc.constant(false), weight: 1 },
            ),
            index: fc.nat(),
          }),
          { maxLength: 9 },
        ),
        { nil: null },
      ),
    ],
    { numRuns: 20 },
  )(
    "pins exactly the models a tab draws, refuses any other without changing the tab, and goes back to the code's pins on null",
    async (graph, picks) => {
      const pool = [
        ...new Set(
          await Promise.all(
            CATEGORY_GRAPHS.map(async (each) => [...(await drawnBy(each))].slice(0, 2)),
          ).then((ids) => [...ids.flat(), "not-a-model"]),
        ),
      ]
      const offered = await drawnBy(graph)
      const own = [...offered].slice(0, 4)
      const models =
        picks?.map(({ own: fromTab, index }) =>
          fromTab && own.length > 0 ? own[index % own.length] : pool[index % pool.length],
        ) ?? null
      const client = await connect()
      const before = await listed(client, graph.key)

      const result = await client.callTool({
        name: "pin_models",
        arguments: { tab: graph.key, models },
      })
      const after = await listed(client, graph.key)
      await client.close()

      const refused = (models ?? []).filter((id) => !offered.has(id))
      if (refused.length > 0) {
        expect(result.isError).toBe(true)
        expect(text(result)).toContain(`doesn't draw ${refused.join(", ")}`)
        expect(after).toEqual(before)
        return
      }
      expect(result.isError).toBeFalsy()
      expect(after).toEqual({
        tab: graph.key,
        from: models == null ? "code" : "pin_models",
        pins: (models ?? graph.pinned ?? []).map((id) => ({ id })),
      })
      expect(tabPinsSchema.parse(JSON.parse(text(result)))).toEqual(after)
    },
  )
})
