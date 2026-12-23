import type { Browser, Request } from "playwright-core"

import { setTimeout as sleep } from "node:timers/promises"

export type Connection = { megabitsPerSecond: number; latencyMs: number }

export type SiteRequest = { path: string; ms: number; problem?: string }

/** One opening of a page, or one click from a page to another. */
export type Load = { name: string; ms: number; requests: SiteRequest[] }

type EndedRequest = { path: string; start: number; end: number; problem?: string }

/** The page can't recover from these failing. A graph data part that's gone, it asks for again. */
const NEEDED = new Set(["document", "script", "stylesheet"])
const QUIET_MS = 500
export const GIVE_UP_MS = 10_000
const PAINT_REPORTED_WITHIN_MS = 5_000

export const loadName = (path: string) => `\`${path}\``

/** A reader on their first visit: a fresh browser profile with nothing cached. */
export async function startVisit(browser: Browser, origin: string, connection?: Connection) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()

  if (connection) {
    const bytesPerSecond = (connection.megabitsPerSecond * 1_000_000) / 8
    const devtools = await context.newCDPSession(page)
    await devtools.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: connection.latencyMs,
      downloadThroughput: bytesPerSecond,
      uploadThroughput: bytesPerSecond,
    })
  }

  const open = new Map<Request, number>()
  const ended: EndedRequest[] = []
  let lastChange = Date.now()

  function end(request: Request, problem?: string) {
    const seenAt = open.get(request)
    if (seenAt === undefined) return
    open.delete(request)
    lastChange = Date.now()
    const { startTime, responseEnd } = request.timing()
    const timed = startTime > 0 && responseEnd >= 0
    ended.push({
      path: new URL(request.url()).pathname,
      start: timed ? startTime : seenAt,
      end: timed ? startTime + responseEnd : lastChange,
      problem,
    })
  }

  page.on("request", (request) => {
    if (new URL(request.url()).origin !== origin) return
    lastChange = Date.now()
    open.set(request, lastChange)
  })
  page.on("response", (response) => {
    const request = response.request()
    const failed = response.status() >= (NEEDED.has(request.resourceType()) ? 400 : 500)
    if (failed) end(request, `answered ${response.status()}`)
  })
  page.on("requestfinished", (request) => end(request))
  page.on("requestfailed", (request) => {
    const error = request.failure()?.errorText ?? "an unknown error"
    end(request, error === "net::ERR_ABORTED" ? undefined : `failed with ${error}`)
  })

  async function requestsSettled(giveUpAt: number) {
    while (open.size > 0 || Date.now() - lastChange < QUIET_MS) {
      if (Date.now() > giveUpAt) {
        for (const request of open.keys()) end(request, `was unanswered at ${GIVE_UP_MS / 1000} s`)
        return
      }
      await sleep(25)
    }
  }

  function takeLoad(name: string, from: number, shownAt: number): Load {
    const requests = ended.splice(0)
    return {
      name,
      ms: Math.max(shownAt, ...requests.map((request) => request.end)) - from,
      requests: requests.map(({ path, start, end: endedAt, problem }) => ({
        path,
        ms: endedAt - start,
        problem,
      })),
    }
  }

  return {
    async openPage(path: string) {
      const from = Date.now()
      const giveUpAt = from + GIVE_UP_MS
      await page.goto(origin + path, { waitUntil: "commit", timeout: GIVE_UP_MS }).catch(() => null)
      await requestsSettled(giveUpAt)
      const shown = page.evaluate(
        () =>
          new Promise<number>((done) => {
            let last = 0
            const observer = new PerformanceObserver((list) => {
              for (const entry of list.getEntries())
                last = Math.max(last, entry.startTime + entry.duration)
            })
            observer.observe({ type: "largest-contentful-paint", buffered: true })
            observer.observe({ type: "longtask", buffered: true })
            setTimeout(() => done(performance.timeOrigin + last), 100)
          }),
      )
      // Chrome doesn't run it in a page the server never answered, or one stuck in a loop.
      const shownAt = await Promise.race([
        shown.catch(() => Date.now()),
        sleep(PAINT_REPORTED_WITHIN_MS).then(() => Date.now()),
      ])
      // The page may have asked for more while the paint was being read.
      await requestsSettled(giveUpAt)
      return takeLoad(loadName(path), from, shownAt)
    },

    /** Clicks each other page's link in the header in turn, then the first page's to come back. */
    async clickThroughPages() {
      const links = page.getByRole("navigation", { name: "Pages" }).getByRole("link")
      const count = await links.count()
      if (count < 2) throw new Error("The header has no links to other pages")

      const loads: Load[] = []
      for (let link = 1; link <= count; link++) {
        const left = new URL(page.url()).pathname
        const giveUpAt = Date.now() + GIVE_UP_MS
        const shown = page.evaluate(
          (giveUpMs) =>
            new Promise<{ from: number; at: number }>((done) => {
              const before = document.querySelector("main")
              document.addEventListener(
                "click",
                (event) => {
                  const settleWhenShown = (now: number) => {
                    const main = document.querySelector("main")
                    const replaced = main != null && main !== before
                    if (!replaced && now - event.timeStamp < giveUpMs) {
                      requestAnimationFrame(settleWhenShown)
                      return
                    }
                    requestAnimationFrame((paintedAt) =>
                      done({
                        from: performance.timeOrigin + event.timeStamp,
                        at: performance.timeOrigin + paintedAt,
                      }),
                    )
                  }
                  requestAnimationFrame(settleWhenShown)
                },
                { once: true, capture: true },
              )
            }),
          GIVE_UP_MS,
        )
        await links.nth(link % count).click()
        const { from, at } = await shown
        // The new page may only now start asking for its data.
        lastChange = Date.now()
        await requestsSettled(giveUpAt)
        loads.push(takeLoad(`\`${left}\` → \`${new URL(page.url()).pathname}\``, from, at))
      }
      return loads
    },

    end: () => context.close(),
  }
}
