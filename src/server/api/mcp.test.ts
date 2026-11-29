import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { describe, expect, it } from "vitest"

import { handleMcp } from "./mcp"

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
