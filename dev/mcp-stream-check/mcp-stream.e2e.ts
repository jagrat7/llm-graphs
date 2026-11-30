import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { describe, expect, inject, it } from "vitest"
import { z } from "zod"

const LIMIT_MS = 5_000
const SESSION_MS = Number(process.env.MCP_SESSION_SECONDS ?? 45) * 1_000
const CALL_EVERY_MS = 4_000
const PROTOCOL_VERSION = "2025-06-18"

const { url, secret } = inject("mcp")
const bearer = { Authorization: `Bearer ${secret}` }
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function requestWithinLimit(
  method: string,
  { headers = {}, rpc }: { headers?: Record<string, string>; rpc?: object } = {},
) {
  const limit = AbortSignal.timeout(LIMIT_MS)
  let head = "no headers"
  try {
    const response = await fetch(url, {
      method,
      headers: rpc
        ? {
            ...headers,
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
            "MCP-Protocol-Version": PROTOCOL_VERSION,
          }
        : headers,
      body: rpc ? JSON.stringify({ jsonrpc: "2.0", ...rpc }) : undefined,
      signal: limit,
    })
    const type = response.headers.get("content-type") ?? ""
    head = `${response.status} ${type}`.trim()
    return { status: response.status, type, body: await response.text() }
  } catch (error) {
    if (!limit.aborted) throw error
    throw new Error(`${method} /api/mcp held the connection open past ${LIMIT_MS}ms (${head})`, {
      cause: error,
    })
  }
}

const initialize = {
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: "mcp-stream-check", version: "1.0.0" },
  },
}

type Exchange = {
  request: string
  status?: number
  type?: string
  openedAt: number
  closedAt?: number
  cutByLimit?: boolean
}

const RpcRequest = z.object({ method: z.string() })
const InitializeReply = z.object({
  result: z.object({ capabilities: z.record(z.string(), z.record(z.string(), z.unknown())) }),
})

const requestName = (init?: RequestInit) => {
  const method = init?.method ?? "GET"
  if (typeof init?.body !== "string") return method
  const rpc = RpcRequest.safeParse(JSON.parse(init.body))
  return rpc.success ? `${method} ${rpc.data.method}` : method
}

const openFor = (exchange: Exchange) =>
  Math.round((exchange.closedAt ?? performance.now()) - exchange.openedAt)

const summary = (exchange: Exchange) =>
  [
    `${exchange.request} → ${exchange.status ?? "no headers"} ${exchange.type ?? ""}`.trim(),
    `open ${openFor(exchange)}ms`,
    exchange.cutByLimit
      ? "until the limit cut it"
      : exchange.closedAt == null
        ? "and still open"
        : "",
  ]
    .filter(Boolean)
    .join(", ")

/** Logs when the server ends each response, reading every body itself so the client's reads can't hide a held one. */
function timedFetch(log: Array<Exchange>) {
  return async (input: string | URL, init?: RequestInit) => {
    const exchange: Exchange = { request: requestName(init), openedAt: performance.now() }
    log.push(exchange)
    const limit = AbortSignal.timeout(LIMIT_MS)
    const close = () => {
      exchange.closedAt ??= performance.now()
      exchange.cutByLimit ??= limit.aborted
    }
    try {
      const response = await fetch(input, {
        ...init,
        signal: init?.signal ? AbortSignal.any([init.signal, limit]) : limit,
      })
      exchange.status = response.status
      exchange.type = response.headers.get("content-type") ?? undefined
      if (!response.body) {
        close()
        return response
      }
      const [forClient, forLog] = response.body.tee()
      void new Response(forLog).arrayBuffer().then(close, close)
      return new Response(forClient, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      })
    } catch (error) {
      close()
      throw error
    }
  }
}

describe("/api/mcp holds no connection open", () => {
  it("answers GET with 405 straight away, even when it asks for an event stream", async () => {
    const response = await requestWithinLimit("GET", {
      headers: { ...bearer, Accept: "text/event-stream" },
    })
    expect(response.status).toBe(405)
    expect(response.type).not.toContain("text/event-stream")
  })

  it("answers DELETE with 405", async () => {
    expect((await requestWithinLimit("DELETE", { headers: bearer })).status).toBe(405)
  })

  it.each(["GET", "POST", "DELETE"])("answers %s without a token with 401", async (method) => {
    const response = await requestWithinLimit(method, method === "POST" ? { rpc: initialize } : {})
    expect(response.status).toBe(401)
  })

  it.each([initialize, { id: 2, method: "tools/list" }])(
    `answers POST $method with JSON that ends within ${LIMIT_MS}ms`,
    async (rpc) => {
      const response = await requestWithinLimit("POST", { headers: bearer, rpc })
      expect(response.status).toBe(200)
      expect(response.type).toMatch(/^application\/json/)
      expect(JSON.parse(response.body)).toMatchObject({ id: rpc.id, result: expect.any(Object) })
    },
  )

  it("advertises no list-change or subscription notifications in initialize", async () => {
    const response = await requestWithinLimit("POST", { headers: bearer, rpc: initialize })
    const { capabilities } = InitializeReply.parse(JSON.parse(response.body)).result
    const notifying = Object.entries(capabilities).flatMap(([name, flags]) =>
      Object.entries(flags)
        .filter(([flag, on]) => on === true && (flag === "listChanged" || flag === "subscribe"))
        .map(([flag]) => `${name}.${flag}`),
    )
    expect(notifying).toEqual([])
  })

  it(
    `serves a real MCP client for ${SESSION_MS / 1_000}s without a GET stream or a request open past ${LIMIT_MS}ms`,
    async () => {
      const log: Array<Exchange> = []
      const client = new Client({ name: "mcp-stream-check", version: "1.0.0" })
      await client.connect(
        new StreamableHTTPClientTransport(new URL(url), {
          requestInit: { headers: bearer },
          fetch: timedFetch(log),
        }),
      )

      const { tools } = await client.listTools()
      expect(tools.map((tool) => tool.name)).toContain("stats")

      const calls = [
        { name: "stats" },
        { name: "list_posts", arguments: { limit: 5 } },
        { name: "list_models" },
      ]
      const toolErrors: Array<string> = []
      let toolCalls = 0
      const endsAt = performance.now() + SESSION_MS
      for (; performance.now() < endsAt; toolCalls++) {
        const call = calls[toolCalls % calls.length]
        const result = await client.callTool(call)
        if (result.isError) toolErrors.push(`${call.name}: ${JSON.stringify(result.content)}`)
        await sleep(CALL_EVERY_MS)
      }
      await client.close()
      await sleep(200)

      const gets = log.filter((exchange) => exchange.request === "GET")
      console.info(
        `${log.length} requests in ${SESSION_MS / 1_000}s, slowest open ${Math.max(...log.map(openFor))}ms; GETs: ${gets.map(summary).join("; ")}`,
      )
      expect(toolCalls).toBeGreaterThan(0)
      expect
        .soft(log.filter((exchange) => exchange.request === "POST tools/call"))
        .toHaveLength(toolCalls)
      expect.soft(toolErrors).toEqual([])
      expect
        .soft(
          log
            .filter(
              (exchange) =>
                exchange.cutByLimit || exchange.closedAt == null || openFor(exchange) > LIMIT_MS,
            )
            .map(summary),
          "requests open past the limit",
        )
        .toEqual([])
      expect
        .soft(
          gets.filter((exchange) => exchange.status !== 405).map(summary),
          "GETs not answered 405",
        )
        .toEqual([])
      expect
        .soft(
          log
            .filter(
              (exchange) =>
                exchange.request.startsWith("POST") &&
                exchange.status !== 202 &&
                !exchange.type?.startsWith("application/json"),
            )
            .map(summary),
          "POSTs not answered with JSON",
        )
        .toEqual([])
    },
    SESSION_MS + 30_000,
  )
})
