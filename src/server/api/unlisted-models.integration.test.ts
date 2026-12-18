import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { encode } from "jpeg-js"
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"

import { CHANGE_RECORDS, SOURCE_STAMPS_KEY } from "#/packages/contracts"

import { MemoryStore, SourceCache, useSourceCache } from "../services/cache/cache"
import { bumpRevision } from "../services/db/revisions"
import { posts, unlistedModels } from "../services/db/schema"
import { useTestDatabase } from "../services/db/test-database"
import { fixtures } from "../services/model-aggregator/fixture-inputs"
import { ProvidersService } from "../services/providers"
import { fetch, network, xEmbed } from "../services/x-posts/test-network"
import { forgetView } from "../services/x-posts/view"
import { parseEmbed } from "../services/x-posts/x-posts"
import { handleMcp } from "./mcp"
import { examples } from "./x-posts"

// Without Start's compiler a server function can't run in a test, so each one runs its handler,
// as it does on the server.
vi.mock("@tanstack/react-start", async (original) => ({
  ...(await original<typeof import("@tanstack/react-start")>()),
  createServerFn: () => ({ handler: <Handler>(handler: Handler) => handler }),
}))

vi.hoisted(() => {
  process.env.TYPESAFE_API_KEY = "test"
})
vi.mock("node:https", async () => {
  const { request } = await import("../services/x-posts/test-network")
  return { request }
})

const payloads = [
  ...Object.values(ProvidersService.metricSources).map((source) => ({
    key: source.cacheKey,
    value: fixtures[source.name],
  })),
  { key: ProvidersService.catalog.cacheKey, value: fixtures.modelsDev },
]
/** The earliest fixture's fetch time, so no copy is stale and nothing reaches for the network. */
const start = Math.min(...payloads.map(({ value }) => Date.parse(value.fetchedAt)))

const POSTS = ["2059000000000000201", "2059000000000000202"]
const LAUNCHED = "2026-12-16T18:00:00.000Z"

beforeEach(async () => {
  const store = new MemoryStore()
  for (const { key, value } of payloads) {
    await store.setWithHashField(key, value, SOURCE_STAMPS_KEY, key, value.fetchedAt)
  }
  useSourceCache(new SourceCache(store, () => start))
  forgetView()
  await useTestDatabase()
  network.reset()
  vi.stubGlobal("fetch", fetch)
  // Posted on launch day: a post from before a model's release isn't kept for it.
  POSTS.forEach((id, index) =>
    network.x.set(id, { ...xEmbed(id, { likes: 10 + index }), created_at: LAUNCHED }),
  )
})

afterAll(() => {
  vi.unstubAllGlobals()
  useSourceCache(undefined)
})

const toolAnswer = z.object({ content: z.tuple([z.object({ text: z.string() })]) })
const text = (result: unknown) => toolAnswer.parse(result).content[0].text

async function call(name: string, args: Record<string, unknown> = {}) {
  const transport = new StreamableHTTPClientTransport(new URL("http://localhost/api/mcp"), {
    fetch: (input, init) => handleMcp(new Request(input, init)),
  })
  const client = new Client({ name: "test", version: "1.0.0" })
  await client.connect(transport)
  const result = await client.callTool({ name, arguments: args })
  await client.close()
  return { isError: result.isError === true, text: text(result) }
}

const listed = z.array(
  z.object({
    id: z.string(),
    unlisted: z.boolean().optional(),
    kept: z.number(),
    releaseDate: z.string().nullable(),
  }),
)
const videoModels = async () =>
  listed.parse(JSON.parse((await call("list_models", { makes: "video" })).text))

async function page() {
  const payload = await examples()
  if (payload == null) throw new Error("No examples")
  return payload
}

describe("a model no board lists yet", () => {
  it("is registered under the id a board would give it, takes posts, and shows on the Examples page with no readings", async () => {
    const added = await call("add_model", {
      name: "Muse Video 2",
      vendor: "meta",
      makes: "video",
      releaseDate: "2026-12-16",
    })
    expect(added.isError).toBe(false)
    expect(JSON.parse(added.text)).toMatchObject({ id: "muse-video-2", makes: "video" })
    const respelled = await call("add_model", {
      name: "MuseVideo 2",
      vendor: "meta",
      makes: "video",
      releaseDate: "2026-12-16",
    })
    expect(JSON.parse(respelled.text)).toMatchObject({ id: "muse-video-2", name: "MuseVideo 2" })
    await call("add_model", {
      name: "Muse Video 2",
      vendor: "meta",
      makes: "video",
      releaseDate: "2026-12-16",
    })
    expect((await videoModels()).filter((model) => /^muse-?video/.test(model.id))).toMatchObject([
      { id: "muse-video-2", unlisted: true },
    ])

    const submitted = await call("submit_posts", {
      model: "muse-video-2",
      posts: [`https://x.com/maker/status/${POSTS[0]}`],
      from: "user",
    })
    expect(JSON.parse(submitted.text).accepted).toMatchObject([
      { model: "muse-video-2", category: "video" },
    ])

    const { models, groups } = await page()
    expect(models.find((model) => model.id === "muse-video-2")).toMatchObject({
      name: "Muse Video 2",
      vendor: "meta",
      releaseDate: "2026-12-16",
      best: {},
    })
    expect(groups).toContainEqual(
      expect.objectContaining({ category: "video", models: ["muse-video-2"], posts: [POSTS[0]] }),
    )
  })

  it("keeps two builds with different dates apart", async () => {
    const add = async (name: string) =>
      JSON.parse(
        (await call("add_model", { name, vendor: "meta", makes: "video", releaseDate: null })).text,
      )
    expect(await add("Muse Video 2 1216")).toMatchObject({ id: "muse-video-2-1216" })
    expect(await add("Muse Video 2 1217")).toMatchObject({ id: "muse-video-2-1217" })
    expect(
      (await videoModels()).filter((model) => model.id.startsWith("muse-video-2")),
    ).toHaveLength(2)
  })

  it("still updates a build a board's undated name can't take, as another build has another date", async () => {
    const { db } = await useTestDatabase()
    await db.insert(unlistedModels).values(
      ["1216", "1217"].map((date) => ({
        id: `happy-horse-1-1-${date}`,
        name: `Happy Horse 1.1 ${date}`,
        vendor: "alibaba",
        makes: "video",
        releaseDate: null,
      })),
    )
    await bumpRevision(db, CHANGE_RECORDS.examples)

    const updated = await call("add_model", {
      name: "Happy Horse 1.1 1217",
      vendor: "alibaba",
      makes: "video",
      releaseDate: "2026-12-17",
    })
    expect(updated.isError).toBe(false)
    expect(JSON.parse(updated.text)).toMatchObject({ id: "happy-horse-1-1-1217" })
    const builds = (await videoModels()).filter((model) => model.id.startsWith("happy-horse-1-1-"))
    expect(builds.toSorted((left, right) => left.id.localeCompare(right.id))).toMatchObject([
      { id: "happy-horse-1-1-1216", unlisted: true, releaseDate: null },
      { id: "happy-horse-1-1-1217", unlisted: true, releaseDate: "2026-12-17" },
    ])
  })

  it("keeps a build's posts its own when another build's date reopens it", async () => {
    // Registered before the boards listed Happy Horse 1.1, which now takes it over.
    const { db } = await useTestDatabase()
    await db.insert(unlistedModels).values({
      id: "happy-horse-1-1-1216",
      name: "Happy Horse 1.1 1216",
      vendor: "alibaba",
      makes: "video",
      releaseDate: "2026-12-16",
    })
    await bumpRevision(db, CHANGE_RECORDS.examples)
    const submitted = await call("submit_posts", {
      model: "happy-horse-1-1-1216",
      posts: [`https://x.com/maker/status/${POSTS[0]}`],
      from: "user",
    })
    expect(JSON.parse(submitted.text).accepted).toMatchObject([{ model: "happy-horse-1-1-1216" }])
    expect((await page()).groups).toContainEqual(
      expect.objectContaining({ models: ["happy-horse-1-1"], posts: [POSTS[0]] }),
    )

    // A second build with another date: the undated board name can take neither now.
    const added = await call("add_model", {
      name: "Happy Horse 1.1 1217",
      vendor: "alibaba",
      makes: "video",
      releaseDate: "2026-12-17",
    })
    expect(added.isError).toBe(false)

    const own = JSON.parse((await call("list_posts", { model: "happy-horse-1-1-1216" })).text)
    expect(own.total).toBe(1)
    const { models, groups } = await page()
    expect(models.map((model) => model.id)).toContain("happy-horse-1-1-1216")
    expect(groups).toContainEqual(
      expect.objectContaining({ models: ["happy-horse-1-1-1216"], posts: [POSTS[0]] }),
    )
  })

  it("screens an agent's find for a taken-over build once, as the board's model, and keeps it the build's", async () => {
    const { db } = await useTestDatabase()
    await db.insert(unlistedModels).values({
      id: "happy-horse-1-1-1216",
      name: "Happy Horse 1.1 1216",
      vendor: "alibaba",
      makes: "video",
      releaseDate: "2026-12-16",
    })
    await bumpRevision(db, CHANGE_RECORDS.examples)
    const cover = encode({ width: 64, height: 36, data: new Uint8Array(64 * 36 * 4) }, 80).data
    network.sites.set(`https://pbs.twimg.com/media/${POSTS[0]}.jpg`, {
      contentType: "image/jpeg",
      body: Buffer.from(cover),
    })
    const credits: Array<Record<string, string>> = []
    network.jev = (body) => {
      const { questions } = z
        .object({ questions: z.record(z.string(), z.object({ instructions: z.string() })) })
        .parse(body)
      credits.push(
        Object.fromEntries(
          Object.entries(questions).flatMap(([key, { instructions }]) =>
            key.startsWith("credited:") ? [[key, instructions]] : [],
          ),
        ),
      )
      return {
        answers: {
          verdict: { choice: "output", probabilities: { output: 0.95 } },
          category: { choice: "video", probabilities: { video: 0.95 } },
          suitable: { noul: 0.9 },
          "credited:happy-horse-1-1-1216": { noul: 0.95 },
        },
      }
    }

    const submitted = await call("submit_posts", {
      model: "happy-horse-1-1-1216",
      posts: [`https://x.com/maker/status/${POSTS[0]}`],
      from: "agent",
    })
    expect(JSON.parse(submitted.text).accepted).toMatchObject([{ model: "happy-horse-1-1-1216" }])
    expect(credits).toHaveLength(1)
    expect(Object.keys(credits[0])).toEqual(["credited:happy-horse-1-1-1216"])
    expect(credits[0]["credited:happy-horse-1-1-1216"]).toContain("credited to Happy Horse 1.1 in")

    await call("add_model", {
      name: "Happy Horse 1.1 1217",
      vendor: "alibaba",
      makes: "video",
      releaseDate: "2026-12-17",
    })
    expect((await page()).groups).toContainEqual(
      expect.objectContaining({
        label: "Happy Horse 1.1 1216",
        models: ["happy-horse-1-1-1216"],
        posts: [POSTS[0]],
      }),
    )
  })

  it("lists an undated language model by default", async () => {
    await call("add_model", { name: "Quill 2", vendor: null, makes: null, releaseDate: null })
    const all = listed.parse(JSON.parse((await call("list_models")).text))
    expect(all.find((model) => model.id === "quill-2")).toMatchObject({ unlisted: true })
  })

  it("is turned down when a board already lists it, with the board's id", async () => {
    const added = await call("add_model", {
      name: "HappyHorse 1.1",
      vendor: "alibaba",
      makes: "video",
      releaseDate: null,
    })
    expect(added.isError).toBe(true)
    expect(added.text).toContain("happy-horse-1-1")
  })

  it("files its posts under the board's model once a board lists it, and never shows twice", async () => {
    // Registered, with a post, while no board listed it; the fixture boards now list it as
    // Happy Horse 1.1.
    const { db } = await useTestDatabase()
    await db.insert(unlistedModels).values({
      id: "happyhorse-1-1",
      name: "HappyHorse 1.1",
      vendor: "alibaba",
      makes: "video",
      releaseDate: "2026-11-01",
    })
    await db.insert(posts).values({
      id: POSTS[0],
      source: "x",
      url: `https://x.com/maker/status/${POSTS[0]}`,
      authorKey: "maker",
      model: "happyhorse-1-1",
      modelName: "HappyHorse 1.1",
      category: "video",
      alt: "",
      pOutput: 1,
      score: 10,
      foundAt: "2026-11-20T00:00:00.000Z",
      content: parseEmbed(xEmbed(POSTS[0], { likes: 10 })),
      loadedAt: "2026-11-20T00:00:00.000Z",
    })
    await bumpRevision(db, CHANGE_RECORDS.examples)

    const submitted = await call("submit_posts", {
      model: "happyhorse-1-1",
      posts: [`https://x.com/maker/status/${POSTS[1]}`],
      from: "user",
    })
    // Kept under the id it was named by; the page files it under the board's model.
    expect(JSON.parse(submitted.text).accepted).toMatchObject([{ model: "happyhorse-1-1" }])

    const { models, groups } = await page()
    const ids = models.map((model) => model.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toContain("happy-horse-1-1")
    expect(ids).not.toContain("happyhorse-1-1")
    expect(groups.filter((group) => group.models.includes("happyhorse-1-1"))).toEqual([])
    expect(
      groups
        .filter((group) => group.category === "video" && group.models.includes("happy-horse-1-1"))
        .flatMap((group) => group.posts)
        .toSorted(),
    ).toEqual(POSTS)

    const video = await videoModels()
    expect(video.filter((model) => model.id === "happyhorse-1-1")).toEqual([])
    // No board dates Happy Horse 1.1, so it keeps the date it was registered with, and the daily
    // search still finds it due.
    expect(video.find((model) => model.id === "happy-horse-1-1")).toMatchObject({
      kept: 2,
      releaseDate: "2026-11-01",
    })
    const listedPosts = JSON.parse((await call("list_posts", { model: "happyhorse-1-1" })).text)
    expect(listedPosts.total).toBe(2)
  })
})
