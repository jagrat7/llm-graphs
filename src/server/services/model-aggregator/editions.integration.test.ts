import { readFile } from "node:fs/promises"
import { afterEach, expect, it, vi } from "vitest"
import {
  BENCHMARK_MIN_MODELS,
  DAY_MS,
  SOURCE_STAMPS_KEY,
  CHECKED_SUFFIX,
} from "#/packages/contracts"
import { SourceCache } from "../cache/cache"
import { ProvidersService } from "../providers"
import { axisSettings, shareSources } from "#/ui/lib/graph-state"
import { metricProviders } from "#/ui/lib/metrics"
import { seededStore, service, settle, sources } from "./fixture-service"
import { fixtures } from "./fixture-inputs"

const cursor = ProvidersService.metricSources.cursorBench
const terminal = ProvidersService.metricSources.terminalBench
afterEach(async () => {
  await settle()
  vi.unstubAllGlobals()
})

function page(version: string, count: number) {
  const cells = ["", "Model", "Score", "Cost / task", "Tokens / task", "Steps / task"]
  const head = cells.map((text) => `<th>${text}</th>`).join("")
  const rows = Array.from(
    { length: count },
    (_, i) =>
      `<tr><td>${i}</td><td>GPT-Test-${i} High</td><td>${i + 1}%</td><td>$1</td><td>2</td><td>3</td></tr>`,
  )
  return `<h1>CursorBench ${version}</h1><table><thead>${head}</thead><tbody>${rows.join("")}</tbody></table>`
}

it("promotes growing editions, keeps both old and newly shared links pinned, and rejects regressions", async () => {
  const clock = { now: Date.parse("2027-01-01") }
  const store = await seededStore(clock)
  const cache = new SourceCache(store, () => clock.now)
  const request = vi.fn<() => Promise<Response>>()
  vi.stubGlobal("fetch", request)
  const refresh = async (version: string, count: number) => {
    clock.now += DAY_MS
    const at = new Date(clock.now).toISOString()
    for (const source of sources)
      await store.setHashField(SOURCE_STAMPS_KEY, source.cacheKey + CHECKED_SUFFIX, at)
    request.mockResolvedValueOnce(new Response(page(version, count)))
    await cache.refreshNow(cursor)
    const app = service(store, clock)
    const board = (await app.getBenchmarkActivity()).benchmarks.find(
      (b) => b.source === cursor.name,
    )!
    return { board, app }
  }
  const size = BENCHMARK_MIN_MODELS + 2
  const initial = await refresh("4.1", size)
  const original = (await initial.app.getSnapshot()).variants.cursorBench
  expect((await refresh("4.2", 2)).board.action).toBe("observe")
  expect((await refresh("4.2", 3)).board.models).toBe(size)
  expect((await refresh("4.2", size)).board.activeId).toBe(cursor.name)
  const { board, app } = await refresh("4.2", size + 1)
  expect(board).toMatchObject({
    activeId: "cursorBench@4.2",
    models: size + 1,
    activity: { modelsAddedAt: null },
    archived: ["4.1"],
  })
  const promoted = await app.getSnapshot()
  expect(promoted.variants.cursorBench).toEqual(original)
  expect(promoted.variants[board.activeId][0].measurements?.score?.label).toContain("4.2")
  const info = ProvidersService.info(promoted.editions)
  const shared = shareSources({ x: "cost", y: "score", ySource: board.activeId }, info)
  expect(shared.ySource).toBe(board.activeId)
  expect(metricProviders("score", info)).not.toContain(cursor.name)
  expect(axisSettings({ x: "cost", y: "score", ySource: cursor.name }, info).x.source).toBe(
    cursor.name,
  )
  expect((await refresh("4.1", size + 2)).board.activeId).toBe(board.activeId)
  expect((await refresh("5.0", size + 3)).board.action).toBe("upgrade")
  await refresh("4.3", size + 2)
  const second = await refresh("4.3", size + 3)
  expect(second.board.archived).toEqual(["4.1", "4.2"])
  await second.app.getSnapshotIndex()
  await settle()
  const restored = await service(store, clock).getSnapshot()
  expect(restored.variants[board.activeId]).toEqual(promoted.variants[board.activeId])
  expect(
    axisSettings({ x: "cost", y: "score", ...shared }, ProvidersService.info(restored.editions)).y
      .source,
  ).toBe(board.activeId)
})

it("checks Terminal-Bench's published release against Harbor even while the pinned board works", async () => {
  const clock = { now: Date.parse("2027-01-01") }
  const store = await seededStore(clock)
  const cache = new SourceCache(store, () => clock.now)
  const rows = fixtures.terminalBench.payload.rows
  const leaderboard = {
    id: rows[0].leaderboard_id,
    package: "terminal-bench/terminal-bench",
    name: "4-2-0",
    title: "Terminal-Bench 4.2",
    dataset_version_ids: [crypto.randomUUID()],
  }
  const flight = JSON.stringify([1, "ab:" + JSON.stringify({ leaderboard, rows: [] }) + "\n"])
  const html = `<h1>TERMINAL-BENCH 4.2</h1><script>self.__next_f.push(${flight})</script>`
  const request = vi.fn<() => Promise<Response>>()
  vi.stubGlobal("fetch", request)
  const incumbent = {
    ...leaderboard,
    name: "4-1-0",
    dataset_version_ids: ["753d0cbf-a35c-4f27-8f78-c25a843f1c69"],
  }
  const refresh = async (extra: boolean) => {
    clock.now += DAY_MS
    const first = rows[0]
    const newRun = {
      ...first,
      id: "additional",
      metadata: { ...first.metadata, model_display: { label: "New model" } },
    }
    request
      .mockResolvedValueOnce(new Response(html))
      .mockResolvedValueOnce(Response.json({ leaderboard, rows: extra ? [...rows, newRun] : rows }))
      .mockResolvedValueOnce(Response.json({ leaderboard: incumbent, rows }))
    return cache.refreshNow(terminal)
  }
  expect((await refresh(false))?.payload.editions?.candidate?.version).toBe("4.2")
  expect((await refresh(true))?.payload.editions?.current.version).toBe("4.2")
  request
    .mockResolvedValueOnce(new Response(html))
    .mockResolvedValueOnce(Response.json({ leaderboard: incumbent, rows }))
  expect(await cache.refreshNow(terminal)).toBeNull()
  expect((await cache.read(terminal))?.payload.editions?.current.version).toBe("4.2")
})

it("keeps refreshing the served Terminal-Bench edition when the publisher's listing can't be accepted", async () => {
  const clock = { now: Date.parse("2027-01-01") }
  const store = await seededStore(clock)
  const cache = new SourceCache(store, () => clock.now)
  const rows = fixtures.terminalBench.payload.rows
  const served = {
    id: rows[0].leaderboard_id,
    package: "terminal-bench/terminal-bench",
    name: "4-1-0",
    title: "Terminal-Bench 4.1",
    dataset_version_ids: ["753d0cbf-a35c-4f27-8f78-c25a843f1c69"],
  }
  // The page lists the same release under a dataset the pinned board doesn't use.
  const listed = { ...served, dataset_version_ids: [crypto.randomUUID()] }
  const flight = JSON.stringify([
    1,
    "ab:" + JSON.stringify({ leaderboard: listed, rows: [] }) + "\n",
  ])
  const html = `<h1>TERMINAL-BENCH 4.1</h1><script>self.__next_f.push(${flight})</script>`
  const first = rows[0]
  const newRun = {
    ...first,
    id: "additional",
    metadata: { ...first.metadata, model_display: { label: "New model" } },
  }
  const request = vi.fn<() => Promise<Response>>()
  vi.stubGlobal("fetch", request)
  request
    .mockResolvedValueOnce(new Response(html))
    .mockResolvedValueOnce(Response.json({ leaderboard: listed, rows }))
    .mockResolvedValueOnce(Response.json({ leaderboard: served, rows: [...rows, newRun] }))
  clock.now += DAY_MS
  const refreshed = await cache.refreshNow(terminal)
  expect(refreshed?.payload.rows).toHaveLength(rows.length + 1)
  expect(refreshed?.payload.editions?.candidate).toBeUndefined()
})

// Regression: on 2026-12-14 the 4.1 board began listing dataset 4.1.1 beside 4.1.0 and stopped refreshing.
it("keeps refreshing Terminal-Bench 4.1 once its board also ranks a patched dataset", async () => {
  const clock = { now: Date.parse("2027-01-01") }
  const store = await seededStore(clock)
  const cache = new SourceCache(store, () => clock.now)
  const rows = fixtures.terminalBench.payload.rows
  const leaderboard = {
    id: rows[0].leaderboard_id,
    package: "terminal-bench/terminal-bench",
    name: "4-1-0",
    title: "Terminal-Bench 4.1",
    dataset_version_ids: [crypto.randomUUID(), "753d0cbf-a35c-4f27-8f78-c25a843f1c69"],
  }
  const flight = JSON.stringify([1, "ab:" + JSON.stringify({ leaderboard, rows: [] }) + "\n"])
  const html = `<h1>TERMINAL-BENCH 4.1</h1><script>self.__next_f.push(${flight})</script>`
  const first = rows[0]
  const newRun = {
    ...first,
    id: "additional",
    metadata: { ...first.metadata, model_display: { label: "New model" } },
  }
  const request = vi.fn<() => Promise<Response>>()
  vi.stubGlobal("fetch", request)
  request
    .mockResolvedValueOnce(new Response(html))
    .mockResolvedValueOnce(Response.json({ leaderboard, rows: [...rows, newRun] }))
  clock.now += DAY_MS
  const refreshed = await cache.refreshNow(terminal)
  expect(refreshed?.payload.rows).toHaveLength(rows.length + 1)
  expect(refreshed?.payload.editions?.candidate).toBeUndefined()
  expect(refreshed?.payload.editions?.current.version ?? "4.1").toBe("4.1")
})

it("serves AutomationBench 1.5.3 on pass^5 beside the 1.0.6 archive that old links name", async () => {
  const clock = { now: Date.parse(fixtures.automationBench.fetchedAt) }
  const store = await seededStore(clock)
  const cache = new SourceCache(store, () => clock.now)
  const route = await readFile(
    new URL("../providers/automation-bench/fixtures/route-module.txt", import.meta.url),
    "utf8",
  )
  const main = "https://framerusercontent.com/sites/demo/script_main.x.mjs"
  const upstream = vi.fn(async (url: string) =>
    url === "https://zapier.com/benchmarks"
      ? new Response(`<script type="module" src="${main}"></script>`)
      : url === main
        ? new Response("import(`./route.mjs`)),path:`/benchmarks`")
        : url === "https://framerusercontent.com/sites/demo/route.mjs"
          ? new Response(route)
          : Response.error(),
  )
  vi.stubGlobal("fetch", upstream)
  const source = ProvidersService.metricSources.automationBench

  clock.now += DAY_MS
  const stored = await cache.refreshNow(source)
  expect(stored?.payload).toEqual(fixtures.automationBench.payload)

  const app = service(store, clock)
  const board = (await app.getBenchmarkActivity()).benchmarks.find(
    (benchmark) => benchmark.source === source.name,
  )!
  expect(board).toMatchObject({
    activeId: "automationBench@1.5.3",
    archived: ["1.0.6"],
    candidate: null,
  })
  expect(board.action).not.toBe("upgrade")

  const { variants, editions } = await app.getSnapshot()
  const neon = (id: typeof board.activeId) =>
    variants[id]?.find((run) => run.entryId === "gemini-4-neon" && run.level === "xhigh")
  expect(neon(board.activeId)?.metrics.score).toBe(71)
  expect(neon(board.activeId)?.measurements?.score?.label).toBe("AutomationBench 1.5.3")
  expect(neon(source.name)?.metrics.score).toBe(56.32)
  expect(neon(source.name)?.measurements?.score?.label).toBe("AutomationBench 1.0.6")

  const info = ProvidersService.info(editions)
  expect(info.presentation[board.activeId].score?.label).toBe("pass^5 reliability")
  expect(info.notes[board.activeId].score).toMatch(/^AutomationBench 1\.5\.3; pass\^5/)
  expect(info.presentation[source.name].score?.label).toBe("Workflow completion")
  expect(info.notes[source.name].score).toMatch(/^AutomationBench 1\.0\.6; strict workflow/)
  expect(metricProviders("score", info)).toContain(board.activeId)
  expect(metricProviders("score", info)).not.toContain(source.name)
  expect(axisSettings({ x: "cost", y: "score", ySource: source.name }, info).y.source).toBe(
    source.name,
  )
})
