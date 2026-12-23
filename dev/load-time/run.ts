/**
 * Opens every page of the build in .output in Chrome, clicks from page to page through the header,
 * and fails when one takes longer than LIMIT_MS. A page has loaded once its main content is
 * painted, the browser is free, and our site has answered everything the page asked for, so one
 * slow request makes its page slow.
 *
 * Each page is timed twice: by one reader on an ordinary connection, which shows a page that
 * sends too much, and with a crowd opening the same page, which shows one that costs the server
 * too much, since the crowd waits in line for it. The crowd is skipped when a page is already slow
 * without it. A page is slow when most of its loads are, so one hiccup on a shared machine passes.
 *
 * Two things aren't timed. Other sites are blocked, such as X's images and the page view counter:
 * their speed isn't ours to fix, and the check shouldn't count as a visit. WebGL is off, because
 * CI has no graphics card and would time itself drawing the 3D graph; its code and data still load.
 *
 * Prints a Markdown report and appends it to `$GITHUB_STEP_SUMMARY` in CI. Needs Google Chrome.
 */
import { appendFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

import { chromium, type Browser } from "playwright-core"

import { PAGES } from "../pages"
import { serveBuild } from "../serve-build"
import { gatherCrowd } from "./crowd"
import { startEdge } from "./edge"
import { anySlow, report, type Rule } from "./report"
import { loadName, startVisit, type Connection, type Load } from "./visit"

const LIMIT_MS = 1_500
const RULE: Rule = { limitMs: LIMIT_MS, loads: 5, slowLoadsToFail: 3 }

/** Lighthouse's desktop connection. */
const ORDINARY_CONNECTION: Connection = { megabitsPerSecond: 10, latencyMs: 40 }

/**
 * GitHub's machines differ about twofold in speed. With 30, `main` passed on the fast ones and
 * failed on the slow ones; with 15 the slowest leaves a quarter of the limit to spare.
 */
const CROWD = 15

const X_POSTS_FIXTURE = fileURLToPath(new URL("../bombadil/x-posts.json", import.meta.url))

const launchChrome = (origin: string) =>
  chromium.launch({
    channel: "chrome",
    args: [
      `--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE ${new URL(origin).hostname}`,
      "--disable-3d-apis",
    ],
  })

async function timePages(browser: Browser, origin: string) {
  const loads: Load[] = []
  for (const path of PAGES) {
    const visit = await startVisit(browser, origin, ORDINARY_CONNECTION)
    const opened = await visit.openPage(path)
    loads.push(opened)
    const failed = opened.requests.some((request) => request.problem)
    if (path === PAGES[0] && !failed) loads.push(...(await visit.clickThroughPages()))
    await visit.end()
  }
  return loads
}

async function timePagesInCrowd(browser: Browser, edge: string, server: string, alone: Load[]) {
  const loads: Load[] = []
  for (const path of PAGES) {
    const requests = alone.findLast((load) => load.name === loadName(path))?.requests ?? []
    const data = requests.filter((request) => request.path.startsWith("/api/"))
    const urls = [...new Set(data.map((request) => server + request.path))]
    const crowd = await gatherCrowd(server + path, urls, CROWD)
    const visit = await startVisit(browser, edge)
    const opened = await visit.openPage(path)
    loads.push({ ...opened, name: `${opened.name} with ${CROWD} others opening it` })
    await visit.end()
    await crowd.leave()
  }
  return loads
}

async function repeat(times: number, timeOnce: () => Promise<Load[]>) {
  const loads: Load[] = []
  for (let time = 0; time < times; time++) loads.push(...(await timeOnce()))
  return loads
}

async function timeBuild() {
  const build = await serveBuild({ X_POSTS_FIXTURE })
  const edge = await startEdge(build.origin)
  const browser = await launchChrome(edge.origin)
  const timeAlone = () => timePages(browser, edge.origin)
  try {
    // The first loads of each kind warm the server up: they'd time the sources it fetches from.
    await timeAlone()
    const alone = await repeat(RULE.loads, timeAlone)
    if (anySlow(alone, RULE)) return alone

    const timeCrowded = () => timePagesInCrowd(browser, edge.origin, build.origin, alone)
    await timeCrowded()
    return [...alone, ...(await repeat(RULE.loads, timeCrowded))]
  } finally {
    await browser.close()
    build.stop()
  }
}

const loads = await timeBuild()
const markdown = report(loads, RULE)

console.log(markdown)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown)
process.exit(anySlow(loads, RULE) ? 1 : 0)
