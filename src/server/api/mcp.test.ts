import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { describe, expect, it, vi } from "vitest"
import { z } from "zod"

import { aggregateModels } from "../services/model-aggregator/derive"
import { allFixtureInputs } from "../services/model-aggregator/fixture-inputs"

import { handleMcp } from "./mcp"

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

vi.mock("./models", () => ({
  snapshot: async () => aggregateModels(allFixtureInputs()).snapshot,
  refreshSources: async (names: Array<string>) => ({
    refreshed: names.map((source) => ({ source, fetchedAt: "2026-12-08T00:00:00.000Z" })),
    added: [],
  }),
}))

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

    expect(
      JSON.parse(text(refreshed)).refreshed.map((each: { source: string }) => each.source),
    ).toEqual(["modelsDev", "designArena"])
    expect(unknown.isError).toBe(true)
  })
})

describe("graph pins", () => {
  it("pins a model the tab draws and lists it as set here", async () => {
    const client = await connect()
    const pinned = await client.callTool({
      name: "pin_models",
      arguments: { tab: "video", models: ["seedance-2-0"] },
    })
    const listed = JSON.parse(text(await client.callTool({ name: "list_pins" })))
    await client.close()

    expect(pinned.isError).toBeFalsy()
    expect(listed.find((tab: { tab: string }) => tab.tab === "video")).toEqual({
      tab: "video",
      label: "Video",
      from: "pin_models",
      pins: [{ id: "seedance-2-0", name: "Seedance 2.0" }],
    })
  })

  it("refuses a model the tab doesn't draw", async () => {
    const client = await connect()
    const result = await client.callTool({
      name: "pin_models",
      arguments: { tab: "video", models: ["seedance-2-5", "claude-opus-5-5"] },
    })
    await client.close()

    expect(result.isError).toBe(true)
    expect(text(result)).toContain("doesn't draw claude-opus-5-5")
  })

  it("goes back to the code's pins on null", async () => {
    const client = await connect()
    await client.callTool({ name: "pin_models", arguments: { tab: "video", models: [] } })
    const reset = JSON.parse(
      text(
        await client.callTool({ name: "pin_models", arguments: { tab: "video", models: null } }),
      ),
    )
    await client.close()

    expect(reset).toMatchObject({ from: "code", pins: [{ id: "seedance-2-5" }] })
  })
})
