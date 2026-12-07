import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js"
import { createServerOnlyFn } from "@tanstack/react-start"
import { z } from "zod"

import { XPostsService } from "../services/x-posts"
import { discoveryModels } from "./x-posts"

const DAY_MS = 24 * 60 * 60 * 1000
const CATEGORIES = [
  "coding",
  "agents",
  "reasoning",
  "chat",
  "speed",
  "image",
  "video",
  "text-to-speech",
  "speech-to-speech",
  "speech-to-text",
] as const

/** The kinds of media a model can make, as discovery files its posts. */
const MEDIA = ["image", "video", "text-to-speech", "speech-to-speech", "speech-to-text"] as const

const reply = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value, null, 1) }],
})

function examplesServer() {
  const server = new McpServer({ name: "llm-graphs-examples", version: "1.0.0" })

  server.registerTool(
    "list_models",
    {
      description:
        "Benchmarked models released recently, newest first, with how many example posts each has. Use an id from here for submit_posts. With `makes`, every model that makes that kind of media instead, release date or not: most media models have none.",
      inputSchema: {
        withinDays: z
          .number()
          .int()
          .positive()
          .max(3650)
          .default(120)
          .describe("Released within this many days. Ignored with `makes`."),
        makes: z
          .enum(MEDIA)
          .optional()
          .describe("Only models that make this media, whatever their release date"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ withinDays, makes }) => {
      const [models, stats] = await Promise.all([discoveryModels(), XPostsService.stats()])
      const kept = new Map(stats.models.map((entry) => [entry.model, entry]))
      const now = Date.now()
      return reply(
        models
          .map((model) => ({
            ...model,
            ageDays: Math.floor((now - Date.parse(model.releaseDate ?? "")) / DAY_MS),
            kept: kept.get(model.id)?.kept ?? 0,
            shown: kept.get(model.id)?.shown ?? 0,
          }))
          .filter((model) =>
            makes == null
              ? Number.isFinite(model.ageDays) && model.ageDays <= withinDays
              : model.makes === makes,
          )
          // Undated models after dated ones, so the newest still come first.
          .toSorted(
            (left, right) =>
              (Number.isFinite(left.ageDays) ? left.ageDays : Infinity) -
              (Number.isFinite(right.ageDays) ? right.ageDays : Infinity),
          ),
      )
    },
  )

  server.registerTool(
    "submit_posts",
    {
      description:
        "Screens X or Bluesky posts and Hacker News stories found for one model: loads each, skips ones already seen, posts without media or under 5 likes, and stories whose site has no preview image or under 10 points, asks Jev whether it shows that model's real output, and keeps the sure ones on the Examples page. With `checked`, keeps every post with media or a site preview image that isn't kept or blocked already, without asking Jev or counting likes or points, including ones Jev turned down before. Takes about a minute for 100 posts.",
      inputSchema: {
        model: z.string().describe("Model id from list_models"),
        posts: z
          .array(z.string())
          .min(1)
          .max(100)
          .describe(
            "X post ids, x.com status links, bsky.app post links or news.ycombinator.com/item?id= links",
          ),
        checked: z
          .boolean()
          .optional()
          .describe(
            "You checked each post shows this model's real output, so Jev and the like and point minimums don't apply",
          ),
        category: z
          .enum(CATEGORIES)
          .optional()
          .describe("Where checked posts file, for a model that makes no media"),
      },
    },
    async ({ model, posts, checked, category }) =>
      reply(
        await XPostsService.submit(posts, model, await discoveryModels(), { checked, category }),
      ),
  )

  server.registerTool(
    "list_posts",
    {
      description:
        "Kept example posts, most liked first, each marked with whether the page shows it (the page caps posts per model and per author) and whether it's blocked.",
      inputSchema: {
        model: z.string().optional().describe("Model id"),
        category: z.enum(CATEGORIES).optional(),
        limit: z.number().int().positive().max(500).default(50),
      },
      annotations: { readOnlyHint: true },
    },
    async (filter) => reply(await XPostsService.list(filter)),
  )

  const blockTarget = {
    post: z
      .string()
      .optional()
      .describe(
        "X post id, x.com status link, bsky.app post link or news.ycombinator.com/item?id= link",
      ),
    author: z
      .string()
      .optional()
      .describe(
        "X or Bluesky handle, with or without @, a Bluesky DID, or hn: and a Hacker News username. Blocking a Bluesky handle also blocks its DID; unblock the DID shown in the block list if the handle has moved on.",
      ),
  }
  server.registerTool(
    "block",
    {
      description:
        "Hides a post, or every post by an author, from the Examples page and from future searches.",
      inputSchema: blockTarget,
      annotations: { destructiveHint: true },
    },
    async (target) => reply(await XPostsService.setBlocked(target, true)),
  )
  server.registerTool(
    "unblock",
    {
      description: "Shows a blocked post or author again.",
      inputSchema: blockTarget,
    },
    async (target) => reply(await XPostsService.setBlocked(target, false)),
  )

  server.registerTool(
    "run_discovery",
    {
      description:
        "Runs the daily search now: 15 Firecrawl searches of X (about 30 of the 1,000 free monthly credits), up to 20 free Bluesky searches and free Show HN searches through Algolia, about 2 minutes.",
    },
    async () => reply(await XPostsService.discover(await discoveryModels())),
  )

  server.registerTool(
    "stats",
    {
      description:
        "Posts kept and shown per model, the page's limits, block lists, and the latest search and submit runs.",
      annotations: { readOnlyHint: true },
    },
    async () => reply(await XPostsService.stats()),
  )

  // McpServer advertises tools.listChanged once a tool is registered, which tells clients to
  // listen on a GET stream this stateless server doesn't keep.
  server.server.registerCapabilities({ tools: { listChanged: false } })
  return server
}

/**
 * Answers one MCP request; each request gets its own server, so nothing is kept between them.
 * Only POST is served: without sessions there's no stream to open on GET or session to end on
 * DELETE, and the spec lets a server answer both with 405
 * (https://modelcontextprotocol.io/specification/2025-06-18/basic/transports#listening-for-messages-from-the-server).
 */
export const handleMcp = createServerOnlyFn(async (request: Request) => {
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { Allow: "POST" } })
  }
  const server = examplesServer()
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })
  await server.connect(transport)
  return transport.handleRequest(request)
})
