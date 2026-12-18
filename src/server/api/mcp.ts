import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js"
import { createServerOnlyFn } from "@tanstack/react-start"
import { z } from "zod"

import { CATEGORY_GRAPHS, type CategoryGraph } from "#/ui/lib/category-graphs"
import { categoryGraphModels } from "#/ui/lib/graph-state"
import {
  DAY_MS,
  EXAMPLE_MEDIA,
  MIN_TEXT_LIKES,
  MIN_TEXT_CHARACTERS,
  MIN_POINTS,
  MIN_LIKES,
} from "#/packages/contracts"

import type { ModelSnapshot } from "./index"

import { GraphPinsService, type GraphPins } from "../services/graph-pins"
import { ModelAggregatorService } from "../services/model-aggregator"
import { ProvidersService } from "../services/providers"
import { XPostsService, type SubmittedBy } from "../services/x-posts"
import { refreshSources, snapshot } from "./models"
import { discoveryModels, modelRoster } from "./x-posts"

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

const reply = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value, null, 1) }],
})

/** A graph tab's pins, with each model's name, and whether they were set here or come from code. */
function tabPins(graph: CategoryGraph, pins: GraphPins, entries: ModelSnapshot["entries"]) {
  const set = pins[graph.key]
  const names = new Map(entries.map((entry) => [entry.id, entry.name]))

  return {
    tab: graph.key,
    label: graph.label,
    from: set == null ? "code" : "pin_models",
    pins: (set ?? graph.pinned ?? []).map((id) => ({ id, name: names.get(id) ?? null })),
  }
}

function examplesServer() {
  const server = new McpServer({ name: "llm-graphs-examples", version: "1.0.0" })

  server.registerTool(
    "list_models",
    {
      description:
        "Benchmarked models released recently, newest first, with how many example posts each has, and models no board lists yet, registered with add_model, marked `unlisted` (undated ones last). Use an id from here for submit_posts. With `makes`, every model that makes that kind of media instead, release date or not: most media models have none.",
      inputSchema: {
        withinDays: z
          .number()
          .int()
          .positive()
          .max(3650)
          .default(120)
          .describe("Released within this many days. Ignored with `makes`."),
        makes: z
          .enum(EXAMPLE_MEDIA)
          .optional()
          .describe("Only models that make this media, whatever their release date"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ withinDays, makes }) => {
      const { models, resolve } = await modelRoster()
      const stats = await XPostsService.stats(resolve)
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
              ? // A registered model is listed undated too: this is the only place to find it.
                (Number.isFinite(model.ageDays) && model.ageDays <= withinDays) ||
                ("unlisted" in model && !Number.isFinite(model.ageDays))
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
    "add_model",
    {
      description:
        "Registers a model no benchmark board lists yet, such as one launched today, so submit_posts can keep its posts. Returns its id. The Examples page shows it with no readings until a board lists it under the same name; its posts then file under the board's model and this one stops showing. Turned down when a board already lists the model: use that id. Calling it again with the same name updates it.",
      inputSchema: {
        name: z
          .string()
          .trim()
          .min(1)
          .max(80)
          .describe('As its maker names it, e.g. "Muse Video 2"'),
        vendor: z
          .string()
          .trim()
          .regex(/^[a-z0-9-]+$/)
          .nullable()
          .describe('Vendor slug as list_models spells it, e.g. "meta", or null'),
        makes: z
          .enum(EXAMPLE_MEDIA)
          .nullable()
          .describe("The media it makes, or null for a language model"),
        releaseDate: z.iso.date().nullable().describe("YYYY-MM-DD, or null when unknown"),
      },
    },
    async (model) => {
      const { entries } = await snapshot()
      return reply(await XPostsService.addUnlisted(model, entries))
    },
  )

  server.registerTool(
    "submit_posts",
    {
      description: `Keeps X or Bluesky posts and Hacker News stories for one model. Always say who found the links with from; a call without it is turned down. from "user" is for links the user sent, already checked: media posts and site previews skip Jev and engagement minimums, so give a category for a model that makes no media. from "agent" is for posts you found yourself: Jev judges each one and they need at least ${MIN_LIKES} likes or ${MIN_POINTS} points. Text-only social posts always require Jev, ${MIN_TEXT_LIKES} likes and ${MIN_TEXT_CHARACTERS} characters of original post text with directly attributed writing, reasoning or code.`,
      inputSchema: {
        model: z.string().describe("Model id from list_models or add_model"),
        posts: z
          .array(z.string())
          .min(1)
          .max(100)
          .describe(
            "X post ids, x.com status links, bsky.app post links or news.ycombinator.com/item?id= links",
          ),
        from: (z.enum(["user", "agent"]) satisfies z.ZodType<SubmittedBy>)
          .optional()
          .describe(
            "Required. user: links the user sent, kept without Jev. agent: posts you found yourself, which Jev screens",
          ),
        category: z
          .enum(CATEGORIES)
          .optional()
          .describe("Where a user's posts file, for a model that makes no media"),
        screen: z
          .boolean()
          .optional()
          .describe("Deprecated: use from. true means agent, false means user"),
      },
    },
    async ({ model, posts, from, category, screen }) => {
      // A registered model a board took over is screened as the board's model, but its posts keep
      // the registered id: the page shows them under the board's model while it holds it, and
      // under the registered one again if another build's date later reopens it.
      // The board's own entry steps aside, so it isn't screened as a rival to itself.
      const { models, filedAs, resolve } = await modelRoster()
      const taken = filedAs(model)
      const roster = taken
        ? [...models.filter((each) => each.id !== resolve(model)), taken]
        : models
      return reply(await XPostsService.submit(posts, model, roster, { from, screen, category }))
    },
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
    async (filter) => reply(await XPostsService.list(filter, (await modelRoster()).resolve)),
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
    "refresh_sources",
    {
      description:
        "Fetches benchmark sources or the models.dev catalog now, instead of when their copies go stale (6 hours for most, a day for models.dev), then rebuilds the model list. Use it when a model just launched and list_models doesn't have it yet. Returns each source's new fetch time, null when the fetch failed and the last good copy stays, and the models the rebuild added.",
      inputSchema: {
        sources: z
          .array(z.enum(ModelAggregatorService.sourceNames))
          .min(1)
          .describe(
            "Source names: modelsDev and modelsDevListing for the catalog, designArena, artificialAnalysisImage, higgsfieldArenaImage and budgetPixelArena for image arenas, and so on",
          ),
      },
    },
    async ({ sources }) => reply(await refreshSources(sources)),
  )

  server.registerTool(
    "stats",
    {
      description:
        "Posts kept and shown per model, the page's limits, block lists, and the latest search and submit runs.",
      annotations: { readOnlyHint: true },
    },
    async () => reply(await XPostsService.stats((await modelRoster()).resolve)),
  )

  server.registerTool(
    "list_pins",
    {
      description:
        "The models each graph tab always opens on, ahead of its strongest models. `from` says whether the tab's pins were set with pin_models or are the defaults in code.",
      annotations: { readOnlyHint: true },
    },
    async () => {
      const [pins, { entries }] = await Promise.all([GraphPinsService.read(), snapshot()])
      return reply(CATEGORY_GRAPHS.map((graph) => tabPins(graph, pins, entries)))
    },
  )

  server.registerTool(
    "pin_models",
    {
      description:
        "Sets the models a graph tab always opens on, replacing its pins, for every reader without their own picks or a link that names models. Pinned models go first and count toward the tab's 9 opening models (4 on a phone) and 3 per vendor (1 on a phone). Takes effect on the next page load. `null` goes back to the defaults in code; `[]` pins nothing.",
      inputSchema: {
        tab: z.enum(CATEGORY_GRAPHS.map((graph) => graph.key)).describe("Graph tab"),
        models: z
          .array(z.string())
          .max(9)
          .nullable()
          .describe("Model ids from list_models, in the order they claim places"),
      },
      annotations: { destructiveHint: true },
    },
    async ({ tab, models }) => {
      const graph: CategoryGraph = CATEGORY_GRAPHS.find((each) => each.key === tab)!
      const modelSnapshot = await snapshot()
      const offered = categoryGraphModels(
        graph,
        ProvidersService.info(modelSnapshot.editions),
        modelSnapshot,
      )
      const missing = (models ?? []).filter((id) => !offered.has(id))
      if (missing.length > 0) {
        throw new Error(`The ${graph.label} tab doesn't draw ${missing.join(", ")}`)
      }
      return reply(tabPins(graph, await GraphPinsService.set(tab, models), modelSnapshot.entries))
    },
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
