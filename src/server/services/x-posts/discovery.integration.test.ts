import { encode } from "jpeg-js"
import { PNG } from "pngjs"
import { fc, it } from "@fast-check/vitest"
import { beforeEach, expect, onTestFinished, vi } from "vitest"
import { z } from "zod"

import {
  BROKEN_AFTER,
  DAY_MS,
  FILTERS_VERSION,
  MAX_P_SEXUALISED,
  MIN_TEXT_CONFIDENCE,
  MIN_TEXT_LIKES,
  STARVED_OUTPUTS,
} from "#/packages/contracts"
import { MemoryStore, SourceCache, useSourceCache } from "../cache/cache"
import { XPostsService } from "./index"
import { releasesOf } from "./test-releases"
import { forgetView } from "./view"
import type { Database } from "../db/client"
import { posts, seenPosts } from "../db/schema"
import { useTestDatabase } from "../db/test-database"
import { discover } from "./discovery"
import { submit } from "./library"
import { imageSize } from "./hn-posts"
import { blueskyView, fetch, network, xMedia, xStatus } from "./test-network"

vi.hoisted(() => {
  process.env.TYPESAFE_API_KEY = "test"
})
vi.mock("node:https", async () => {
  const { request } = await import("./test-network")
  return { request }
})

const requestSchema = z.object({
  assets: z.record(z.string(), z.object({ data_base64: z.string() })).optional(),
})

const jpeg = (width: number, height: number) =>
  Buffer.from(
    encode({ width, height, data: new Uint8Array(width * height * 4).fill(128) }, 80).data,
  )

function png(width: number, height: number) {
  const image = new PNG({ width, height })
  image.data.fill(200)
  return PNG.sync.write(image)
}

const magi = {
  id: "magi-2",
  name: "MAGI-2",
  vendor: null,
  releaseDate: "2026-11-01",
  makes: "video" as const,
}

const DID = "did:plc:artist"
const CLIP = "https://video.bsky.app/watch/did%3Aplc%3Aartist/bafkreiclip/thumbnail.jpg"
const TALL = "https://pbs.twimg.com/media/tall.jpg"
const TINY = "https://pbs.twimg.com/tweet_video_thumb/tiny.jpg"
const SITE = "https://stillwet.art/"

let db: Database

beforeEach(async () => {
  ;({ db } = await useTestDatabase())
  useSourceCache(new SourceCache(new MemoryStore()))
  forgetView()
  network.reset()
  vi.stubGlobal("fetch", fetch)
  network.bluesky.set(
    `${DID}/3n3lxewjoa22x`,
    blueskyView(DID, "artist.bsky.social", "3n3lxewjoa22x", {
      thumb: CLIP,
      width: 1920,
      height: 1080,
    }),
  )
  network.sites.set(CLIP, { contentType: "image/jpeg", body: jpeg(1920, 1080) })
  network.x.set(
    "2059000000000000010",
    xStatus("2059000000000000010", { likes: 20, preview: TALL, width: 335, height: 1584 }),
  )
  network.sites.set(TALL, { contentType: "image/jpeg", body: jpeg(335, 1584) })
  network.x.set(
    "2059000000000000011",
    xStatus("2059000000000000011", { likes: 20, preview: TINY, width: 256, height: 256 }),
  )
  network.sites.set(TINY, { contentType: "image/jpeg", body: jpeg(256, 256) })
  network.hn.set("50200000", {
    objectID: "50200000",
    title: "Show HN: A film made with MAGI-2",
    url: SITE,
    author: "artist",
    created_at: "2026-12-01T00:00:00Z",
    points: 30,
    num_comments: 2,
  })
  network.sites.set(SITE, {
    contentType: "text/html",
    body: Buffer.from(`<meta property="og:image" content="${SITE}card.png">`),
  })
  network.sites.set(`${SITE}card.png`, { contentType: "image/png", body: png(2400, 1260) })
})

it("shows Jev each post's cover refitted to its limits, from the resize the site serves", async () => {
  const covers = [
    {
      what: "a Bluesky video's full-size cover",
      link: `https://bsky.app/profile/${DID}/post/3n3lxewjoa22x`,
      width: 1568,
      height: 882,
      from: CLIP,
    },
    {
      what: "a tall X image, from X's largest resize",
      link: "https://x.com/i/status/2059000000000000010",
      width: 332,
      height: 1568,
      from: `${TALL}?name=large`,
    },
    {
      what: "a tiny X cover, enlarged",
      link: "https://x.com/i/status/2059000000000000011",
      width: 280,
      height: 280,
      from: `${TINY}?name=large`,
    },
    {
      what: "a Hacker News site's large PNG preview",
      link: "https://news.ycombinator.com/item?id=50200000",
      width: 1568,
      height: 823,
      from: `${SITE}card.png`,
    },
  ]

  for (const { what, link, width, height, from } of covers) {
    const sent: Array<ReturnType<typeof imageSize>> = []
    network.requested.length = 0
    network.jev = (body) => {
      for (const asset of Object.values(requestSchema.parse(body).assets ?? {})) {
        sent.push(imageSize(Buffer.from(asset.data_base64, "base64")))
      }
      return {
        answers: {
          verdict: { choice: "output", probabilities: { output: 0.95 } },
          category: { choice: "video", probabilities: { video: 0.9 } },
          suitable: { noul: 0.2 },
          sexualised: { noul: 0 },
          "m:magi-2": { noul: 0.9 },
        },
      }
    }

    const report = await submit([link], magi.id, releasesOf([magi]), { from: "agent" })

    expect(sent, what).toEqual([{ width, height, format: "jpeg" }])
    expect(report, what).toMatchObject({ screened: 1, accepted: [], errors: [] })
    expect(network.requested, what).toContain(from)
  }
})

const writer = { ...magi, id: "writer", name: "Writer", makes: null }
const passage =
  "Writer wrote this:\n“The ferry left at six. She watched it round the headland, then unfolded the timetable and drew a line through Tuesday.”"

function textAnswers() {
  return {
    verdict: { choice: "output", probabilities: { output: MIN_TEXT_CONFIDENCE } },
    category: { choice: "chat", probabilities: { chat: MIN_TEXT_CONFIDENCE } },
    suitable: { noul: MIN_TEXT_CONFIDENCE },
    sexualised: { noul: 0 },
    sample: { noul: MIN_TEXT_CONFIDENCE },
    "credited:writer": { noul: MIN_TEXT_CONFIDENCE },
  }
}

it("admits a text sample after it gains likes and publishes the original X and Bluesky text", async () => {
  const id = "2059000000000000012"
  const status = xStatus(id, { text: passage, likes: MIN_TEXT_LIKES - 1 })
  network.x.set(id, { ...status, media: null })
  network.jev = () => ({ answers: textAnswers() })
  const submitX = () => submit([id], writer.id, releasesOf([writer]), { screen: true })
  expect(await submitX()).toMatchObject({ screened: 0, accepted: [] })
  network.x.set(id, { ...status, media: null, likes: MIN_TEXT_LIKES })
  expect(await submitX()).toMatchObject({ screened: 1, accepted: [{ category: "chat" }] })

  const key = "3n3lxewjoa22y"
  const view = blueskyView(DID, "artist.bsky.social", key)
  network.bluesky.set(`${DID}/${key}`, {
    ...view,
    embed: undefined,
    likeCount: MIN_TEXT_LIKES,
    record: { ...view.record, text: passage },
  })
  await submit([`https://bsky.app/profile/${DID}/post/${key}`], writer.id, releasesOf([writer]), {
    from: "user",
    category: "chat",
  })
  const gallery = await XPostsService.examples()
  expect(gallery?.posts).toHaveLength(2)
  expect(gallery?.posts).toEqual(
    expect.arrayContaining(
      ["x", "bluesky"].map((source) =>
        expect.objectContaining({ source, text: passage, media: [] }),
      ),
    ),
  )
})

it("requires strong independent evidence for text even on directly submitted links", async () => {
  const id = "2059000000000000013"
  const direct = () =>
    submit([id], writer.id, releasesOf([writer]), { from: "user", category: "chat" })
  const status = xStatus(id, { text: passage, likes: MIN_TEXT_LIKES })
  network.x.set(id, { ...status, media: null, likes: MIN_TEXT_LIKES - 1 })
  expect(await direct()).toMatchObject({ screened: 0, accepted: [] })
  network.x.set(id, { ...status, media: null, text: "A short reaction" })
  expect(await direct()).toMatchObject({ screened: 0, accepted: [] })
  network.x.set(id, { ...status, media: null })
  const weak = MIN_TEXT_CONFIDENCE - 0.01
  for (const change of [
    { sample: { noul: weak } },
    { suitable: { noul: weak } },
    { sexualised: { noul: MAX_P_SEXUALISED } },
    { "credited:writer": { noul: weak } },
    { verdict: { choice: "output", probabilities: { output: weak } } },
    { category: { choice: "chat", probabilities: { chat: weak } } },
    { category: { choice: "reasoning", probabilities: { reasoning: 1 } } },
  ]) {
    network.jev = () => ({ answers: { ...textAnswers(), ...change } })
    expect(await direct()).toMatchObject({ screened: 1, accepted: [], errors: [] })
  }
  network.jev = () => ({ answers: { ...textAnswers(), sample: undefined } })
  expect(await direct()).toMatchObject({ accepted: [], errors: [expect.any(String)] })
  expect((await XPostsService.list({})).total).toBe(0)
})

function offerMedia(id: string, type: "photo" | "video") {
  network.x.set(id, xStatus(id, { likes: 20, preview: TALL, type }))
  return submit([id], writer.id, releasesOf([writer]), { from: "agent" })
}

it("requires readable writing on a screenshot and visible actions for automation", async () => {
  const answers = { ...textAnswers(), writing: { noul: 1 }, automation: { noul: 1 } }
  const rejected = { screened: 1, accepted: [], errors: [] }
  network.jev = () => ({ answers })
  expect(await offerMedia("2059000000000000014", "video")).toMatchObject(rejected)
  network.jev = () => ({ answers: { ...answers, writing: { noul: 0.1 } } })
  expect(await offerMedia("2059000000000000015", "photo")).toMatchObject(rejected)

  const run = { ...answers, category: { choice: "agents", probabilities: { agents: 1 } } }
  network.jev = () => ({ answers: { ...run, automation: { noul: 0.2 } } })
  expect(await offerMedia("2059000000000000016", "video")).toMatchObject(rejected)
  network.jev = () => ({ answers: run })
  expect(await offerMedia("2059000000000000017", "video")).toMatchObject({
    accepted: [{ category: "agents" }],
    errors: [],
  })
  network.jev = () => ({ answers })
  expect(await offerMedia("2059000000000000018", "photo")).toMatchObject({
    accepted: [{ category: "chat" }],
    errors: [],
  })
})

it("screens intentional ellipses but skips padded samples", async () => {
  const id = "2059000000000000019"
  const direct = () =>
    submit([id], writer.id, releasesOf([writer]), { from: "user", category: "chat" })
  const post = (text: string) => ({
    ...xStatus(id, { text, likes: MIN_TEXT_LIKES }),
    media: null,
  })
  network.jev = () => ({ answers: textAnswers() })
  network.x.set(
    id,
    post(`Writer ${" ".repeat(150)} wrote this https://example.org/${"a".repeat(150)}`),
  )
  expect(await direct()).toMatchObject({ screened: 0, accepted: [], errors: [] })
  network.x.set(id, post(`${passage} Perhaps the sea remembered…`))
  expect(await direct()).toMatchObject({
    screened: 1,
    accepted: [{ category: "chat" }],
    errors: [],
  })
})

it("files a post under the model it names and credits, even when the searched media model came out later", async () => {
  const image = {
    ...writer,
    id: "writer-image",
    name: "Writer Image",
    makes: "image" as const,
    releaseDate: "2026-11-25",
  }
  const mini = { ...writer, name: "Writer Mini" }
  const id = "2059000000000000022"
  const text = "Writer Mini wrote this"
  network.x.set(id, xStatus(id, { text, likes: 20, preview: TALL, type: "photo" }))
  network.jev = () => ({
    answers: {
      ...textAnswers(),
      "credited:writer-image": { noul: 0 },
      writing: { noul: 1 },
      automation: { noul: 0 },
    },
  })
  const report = await submit([id], image.id, releasesOf([image, mini]), { from: "agent" })
  expect(report).toMatchObject({ accepted: [{ model: writer.id, category: "chat" }], errors: [] })
})

it("can credit automation shown in a later screenshot after a video title card", async () => {
  const id = "2059000000000000023"
  const titleCard = xStatus(id, { likes: 20, preview: TALL })
  const screenshot = png(640, 480)
  const preview = "https://pbs.twimg.com/media/run.png"
  network.sites.set(preview, { contentType: "image/png", body: screenshot })
  network.x.set(id, {
    ...titleCard,
    media: { all: [...titleCard.media.all, xMedia("photo", preview, 640, 480)] },
  })
  network.jev = (request) => {
    const images = Object.values(requestSchema.parse(request).assets ?? {})
    const visible = images.some((image) => image.data_base64 === screenshot.toString("base64"))
    return {
      answers: {
        ...textAnswers(),
        category: { choice: "agents", probabilities: { agents: 1 } },
        writing: { noul: 0 },
        automation: { noul: visible ? 1 : 0 },
      },
    }
  }
  const report = await submit([id], writer.id, releasesOf([writer]), { from: "agent" })
  expect(report).toMatchObject({ accepted: [{ category: "agents" }], errors: [] })
  expect((await XPostsService.examples())?.posts).toMatchObject([
    { id, media: [{ kind: "video" }, { kind: "photo", previewUrl: preview }] },
  ])
})

it("refreshes counts without replacing a screened sample with an unchecked caption or edit", async () => {
  const shot = "2059000000000000020"
  const text = "2059000000000000021"
  const status = xStatus(text, { text: passage, likes: MIN_TEXT_LIKES })
  network.jev = () => ({
    answers: { ...textAnswers(), writing: { noul: 1 }, automation: { noul: 0 } },
  })
  await offerMedia(shot, "photo")
  network.x.set(text, { ...status, media: null })
  await submit([text], writer.id, releasesOf([writer]), { from: "agent" })

  network.x.set(shot, { ...xStatus(shot), media: null })
  network.x.set(text, { ...status, media: null, likes: MIN_TEXT_LIKES + 1 })
  expect(await XPostsService.refresh("all")).toMatchObject({ failed: 1, updated: 1 })
  network.x.set(text, {
    ...xStatus(text, { text: "New caption", likes: MIN_TEXT_LIKES }),
    media: null,
  })
  expect(await XPostsService.refresh("all")).toMatchObject({ failed: 2, updated: 0 })

  const gallery = await XPostsService.examples()
  expect(gallery?.posts).toMatchObject([
    { id: text, text: passage, likes: MIN_TEXT_LIKES + 1 },
    { id: shot, media: [{ kind: "photo" }] },
  ])
})

it("offers a post again after its site or Jev failed, but not once it was judged", async () => {
  const id = "2059000000000000024"
  const offer = () => submit([id], writer.id, releasesOf([writer]), { from: "agent" })
  const post = xStatus(id, { likes: 20, preview: TALL, type: "photo" })
  const failed = { candidates: 1, accepted: [], errors: [expect.any(String)] }

  network.x.set(id, { ...post, author: null })
  expect(await offer()).toMatchObject({ ...failed, screened: 0 })
  network.x.set(id, post)
  network.jev = () => ({ answers: {} })
  expect(await offer()).toMatchObject({ ...failed, screened: 1 })
  network.jev = () => ({
    answers: { ...textAnswers(), writing: { noul: 0 }, automation: { noul: 0 } },
  })
  expect(await offer()).toMatchObject({ screened: 1, accepted: [], errors: [] })
  expect(await offer()).toMatchObject({ candidates: 0, alreadySeen: 1 })
})

it("says a run is broken when Jev or a site fails every post, but not for one bad post", async () => {
  const ids = Array.from({ length: BROKEN_AFTER }, (_, index) => `20590000000000001${index}0`)
  const offer = () => submit(ids, writer.id, releasesOf([writer]), { from: "agent" })
  for (const id of ids) {
    network.x.set(id, xStatus(id, { likes: 20, preview: TALL, type: "photo" }))
  }
  network.jev = () => ({ answers: {} })
  expect((await offer()).broken).toEqual([
    expect.stringContaining(`Screening failed ${BROKEN_AFTER} times: `),
  ])

  const [bad, ...rest] = ids
  for (const id of rest) network.x.set(id, { id })
  network.x.set(bad, xStatus(bad, { likes: 20, preview: TALL, type: "photo" }))
  expect(await offer()).toMatchObject({ errors: ids.map(() => expect.any(String)), broken: [] })
  network.x.set(bad, { id: bad })
  expect((await offer()).broken).toEqual([
    expect.stringContaining(`Loading posts from X failed ${BROKEN_AFTER} times: `),
  ])
})

it("offers Jev a media category only when the model, or one the post names, makes that media", async () => {
  const offered: Array<Array<string>> = []
  const question = z.object({
    questions: z.object({ category: z.object({ criteria: z.record(z.string(), z.string()) }) }),
  })
  network.jev = (body) => {
    offered.push(Object.keys(question.parse(body).questions.category.criteria))
    return { answers: textAnswers() }
  }
  const media = ["image", "video", "text-to-speech", "speech-to-speech", "speech-to-text"]
  const offer = async (id: string, text: string) => {
    network.x.set(id, xStatus(id, { text, likes: 20, preview: TALL }))
    const models = [writer, { ...magi, name: "Film Maker" }]
    await submit([id], writer.id, releasesOf(models), { from: "agent" })
    return offered.at(-1)?.filter((key) => media.includes(key))
  }

  expect(await offer("2059000000000000030", "Writer coded this game")).toEqual([])
  expect(await offer("2059000000000000031", "Writer's script, shot in Film Maker")).toEqual([
    "video",
  ])
  for (const keys of offered) expect(keys).toEqual(expect.arrayContaining(["coding", "none"]))
})

/** A model its board lists once for each way it was run, as with GPT-6.3 Astra. */
const runs = ["nova-2", "nova-2-persistent", "nova-2-default-prompt"].map((id) => ({
  id,
  name: "Claude Nova 2",
  vendor: "anthropic",
  releaseDate: "2026-11-30",
  makes: null,
}))

function novaPosts(count: number) {
  for (let index = 0; index < count; index++) {
    const rkey = `3n3lxewjo${String.fromCharCode(97 + index)}222`
    const view = blueskyView(DID, "artist.bsky.social", rkey, {
      thumb: CLIP,
      width: 1920,
      height: 1080,
    })
    network.bluesky.set(`${DID}/${rkey}`, {
      ...view,
      likeCount: 20,
      record: { ...view.record, text: "One prompt, one game, by Nova 2", createdAt: NOVA_DAY },
    })
  }
}
const NOVA_DAY = "2026-12-01T00:00:00.000Z"
const DISCOVERED_AT = Date.parse("2026-12-02T06:00:00Z")

const novaAnswers =
  (category: Record<string, number>, credit = 0.95) =>
  (body: unknown) => {
    const { questions } = z.object({ questions: z.record(z.string(), z.unknown()) }).parse(body)
    const credits = Object.keys(questions).filter((key) => key.startsWith("credited:"))
    return {
      answers: {
        verdict: { choice: "output", probabilities: { output: 0.95 } },
        category: { choice: "coding", probabilities: category },
        suitable: { noul: 0.9 },
        sexualised: { noul: 0 },
        writing: { noul: 0 },
        automation: { noul: 0 },
        ...Object.fromEntries(credits.map((key) => [key, { noul: credit }])),
      },
    }
  }

it("finds a new model's posts by the name people use and keeps them, however many times a board lists it", async () => {
  network.bluesky.clear()
  novaPosts(1)
  network.jev = novaAnswers({ coding: 0.95 })
  const report = await discover(releasesOf(runs), DISCOVERED_AT)
  expect(report).toMatchObject({
    accepted: [{ model: "nova-2", category: "coding" }],
    trending: [{ model: "Claude Nova 2", found: 1, outputs: 1, kept: 1 }],
    broken: [],
  })
  expect((await XPostsService.examples())?.posts).toHaveLength(1)
})

function skipSearchGaps() {
  vi.useFakeTimers({ toFake: ["setTimeout"] }).setTimerTickMode("nextTimerAsync")
  onTestFinished(() => void vi.useRealTimers())
}

it("searches for speech models with under 3 live examples that 20 others outrank, a different one each run", async () => {
  skipSearchGaps()
  network.bluesky.clear()
  const crowd = Array.from({ length: 20 }, (_, index) => {
    const view = blueskyView(DID, "artist.bsky.social", `crowd${index}`)
    const text = `Nova ${index + 10} is out`
    network.bluesky.set(`${DID}/crowd${index}`, {
      ...view,
      likeCount: 0,
      record: { ...view.record, text },
    })
    return { ...runs[0], id: `nova-${index + 10}`, name: `Nova ${index + 10}` }
  })
  const voices = ["Voice 2", "Voice 3", "Voice 4"].map((name) => ({
    ...magi,
    id: name,
    name,
    releaseDate: null,
    makes: "text-to-speech" as const,
  }))
  const scribe = { ...voices[0], id: "scribe", name: "Scribe 3", makes: "speech-to-text" as const }
  const foundAt = new Date(DISCOVERED_AT).toISOString()
  const examples = ["Voice 2", "Voice 4"].flatMap((name) =>
    [0, 1, 2].map((index) => ({
      id: `${name} ${index}`,
      source: "x",
      url: `https://x.com/i/status/${name} ${index}`,
      authorKey: "maker",
      model: name,
      modelName: name,
      category: "text-to-speech",
      alt: "",
      pOutput: 1,
      score: 20,
      foundAt,
      goneAt: name === "Voice 2" && index === 0 ? foundAt : null,
    })),
  )
  await db.insert(posts).values(examples)
  const releases = releasesOf([...crowd, ...voices, scribe])
  const searched = async (day: number) => {
    const { trending } = await discover(releases, DISCOVERED_AT + day * DAY_MS)
    expect(trending).toHaveLength(22)
    return trending.slice(0, 2).map(({ model }) => model)
  }

  expect([await searched(0), await searched(1), await searched(2)]).toEqual([
    ["Voice 2", "Scribe 3"],
    ["Voice 3", "Scribe 3"],
    ["Voice 2", "Scribe 3"],
  ])
})

it("says a run is broken when a model's posts show its output and every one is dropped", async () => {
  network.bluesky.clear()
  novaPosts(STARVED_OUTPUTS)
  network.jev = novaAnswers({ coding: 0.4, none: 0.6 })
  expect(await discover(releasesOf(runs), DISCOVERED_AT)).toMatchObject({
    accepted: [],
    trending: [{ outputs: STARVED_OUTPUTS, kept: 0 }],
    broken: [expect.stringContaining("Claude Nova 2 got no example")],
  })
})

it("doesn't blame the filters for posts that credit another model, and counts a post for the one that got it", async () => {
  network.bluesky.clear()
  novaPosts(STARVED_OUTPUTS)
  network.jev = novaAnswers({ coding: 0.95 }, 0.2)
  expect(await discover(releasesOf(runs), DISCOVERED_AT)).toMatchObject({
    accepted: [],
    trending: [{ found: STARVED_OUTPUTS, outputs: 0, kept: 0 }],
    broken: [],
  })

  const rival = { ...runs[0], id: "vega-3", name: "Vega 3" }
  const [key, post] = [...network.bluesky][0] ?? []
  const view = z.looseObject({ record: z.looseObject({}) }).parse(post)
  network.bluesky.clear()
  network.bluesky.set(`${key}x`, {
    ...view,
    uri: `at://${DID}/app.bsky.feed.post/3n3lxewjoz222`,
    record: { ...view.record, text: "I asked Nova 2 and Vega 3, and Vega 3 made this game" },
  })
  network.jev = (body) => {
    const { answers } = novaAnswers({ coding: 0.95 })(body)
    return { answers: { ...answers, "credited:nova-2": { noul: 0.1 } } }
  }
  const { trending, accepted } = await discover(releasesOf([...runs, rival]), DISCOVERED_AT)
  expect(accepted).toMatchObject([{ model: "vega-3" }])
  expect(new Map(trending.map(({ model, kept }) => [model, kept]))).toEqual(
    new Map([
      ["Claude Nova 2", 0],
      ["Vega 3", 1],
    ]),
  )
})

it("looks again only at a post older filters turned down, and saves why each one was kept or not", async () => {
  network.bluesky.clear()
  novaPosts(3)
  const [fresh, older, seen] = [...network.bluesky.keys()].map((key) => key.replace(`${DID}/`, ""))
  // A build from before the ledger saves only these two columns.
  await db.insert(seenPosts).values([
    { id: older, filters: FILTERS_VERSION - 1 },
    { id: seen, filters: FILTERS_VERSION },
  ])
  network.jev = novaAnswers({ coding: 0.4, none: 0.6 })
  expect(await discover(releasesOf(runs), DISCOVERED_AT)).toMatchObject({ candidates: 2 })
  const rows = await db.select().from(seenPosts)
  expect(new Map(rows.map(({ id, filters, ruling }) => [id, [filters, ruling]]))).toEqual(
    new Map([
      [fresh, [FILTERS_VERSION, "category unsure"]],
      [older, [FILTERS_VERSION, "category unsure"]],
      [seen, [FILTERS_VERSION, null]],
    ]),
  )
})

it.prop(
  [
    fc.array(
      fc.record({ credit: fc.constantFrom(0.2, 0.95), coding: fc.constantFrom(0.4, 0.95) }),
      {
        maxLength: 8,
      },
    ),
  ],
  { numRuns: 10 },
)(
  "replays a run's posts to the same counts the run reported, from the ledger alone",
  async (shown) => {
    ;({ db } = await useTestDatabase())
    network.bluesky.clear()
    novaPosts(shown.length)
    let next = 0
    network.jev = (body) => {
      const { coding, credit } = shown[next++]
      return novaAnswers({ coding, none: 1 - coding }, credit)(body)
    }
    const { trending } = await discover(releasesOf(runs), DISCOVERED_AT)
    network.jev = () => {
      throw new Error("A replay asks Jev nothing")
    }

    const [release, ...others] = await XPostsService.replay()
    expect(others).toEqual([])
    const { found, outputs, kept } = trending[0]
    expect(release).toMatchObject({ searched: 1, found, outputs, kept, keptThen: kept })
    expect(found).toBe(shown.length)
    const dropped = Object.values(release.dropped).reduce((sum, count) => sum + count, 0)
    expect(kept + dropped).toBe(found)
    const released = Date.parse(runs[0].releaseDate)
    expect(release.daysToFirst).toBe(
      kept > 0 ? Math.floor((DISCOVERED_AT - released) / DAY_MS) : null,
    )
  },
)

it("replays a post under the release that got it, and times a release from its launch, not its listing", async () => {
  network.bluesky.clear()
  network.jev = novaAnswers({ coding: 0.95 })
  const listed = { ...runs[0], releaseDate: null, listedAt: "2026-11-30" }
  await discover(releasesOf([listed]), DISCOVERED_AT)

  novaPosts(1)
  const [key, post] = [...network.bluesky][0]
  const view = z.looseObject({ record: z.looseObject({}) }).parse(post)
  const text = "I asked Nova 2 and Vega 3, and Vega 3 made this game"
  network.bluesky.set(key, { ...view, record: { ...view.record, text } })
  network.jev = (body) => {
    const { answers } = novaAnswers({ coding: 0.95 })(body)
    // The id OpenRouter's name gives it.
    return { answers: { ...answers, "credited:claude-nova-2": { noul: 0.1 } } }
  }
  const vega = { ...runs[0], id: "vega-3", name: "Vega 3" }
  await discover(
    releasesOf([listed, { ...vega, releaseDate: null, listedAt: "2026-11-30" }]),
    DISCOVERED_AT,
  )
  const replayed = async () =>
    new Map((await XPostsService.replay()).map((release) => [release.model, release]))
  expect((await replayed()).get("Vega 3")).toMatchObject({ kept: 1, keptThen: 1, daysToFirst: 2 })
  expect((await replayed()).get("Claude Nova 2")).toMatchObject({ found: 1, kept: 0, keptThen: 0 })

  await discover(releasesOf([runs[0], { ...vega, releaseDate: "2026-11-25" }]), DISCOVERED_AT)
  expect((await replayed()).get("Vega 3")).toMatchObject({ released: "2026-11-25", daysToFirst: 7 })
})
