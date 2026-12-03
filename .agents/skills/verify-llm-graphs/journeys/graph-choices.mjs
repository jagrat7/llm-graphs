/**
 * Each graph tab keeps what the reader changed on its chart, the view, the log axes and the
 * Pareto frontier, in the `graph-choices` cookie, while the settings stay the default for
 * every graph. Sets all three on one tab, checks another tab keeps its own, that the first
 * comes back after a trip to Examples and after a fresh load, that Copy link carries the view
 * and log axes, and that a link's own choices win over the cookie. Name the tabs with FIRST
 * and SECOND (their chip labels) and the log metric with METRIC, e.g. `FIRST=Coding`.
 */
const FIRST = process.env.FIRST ?? "Coding"
const SECOND = process.env.SECOND ?? "Puzzles"
const METRIC = process.env.METRIC ?? "cost"

export default async function graphChoices({ page, step, check, cookies }) {
  const frame = page.locator('[data-chart-frame="loaded"]')
  const view = page.getByRole("group", { name: "Chart view" })
  const tabs = page.getByRole("navigation", { name: "Graphs by category" })
  const pages = page.getByRole("navigation", { name: "Pages" })
  const logToggle = page.locator(`button[data-metric="${METRIC}"]`)
  const frontier = page.getByRole("button", { name: "Pareto frontier" })

  const settle = async () => {
    await frame.waitFor({ timeout: 60_000 })
    await page.waitForTimeout(900)
  }
  const pressed = async (locator) =>
    (await locator.count()) > 0 ? (await locator.getAttribute("aria-pressed")) === "true" : null
  const openTab = async (label) => {
    await tabs.getByRole("link", { name: label, exact: true }).click()
    await settle()
  }
  const pickView = async (label) => {
    await view.getByRole("button", { name: label }).click()
    await page.waitForTimeout(900)
  }
  const state = async () => {
    const url = new URL(page.url())
    return {
      url: page.url(),
      viewInLink: url.searchParams.get("view"),
      logInLink: url.searchParams.has("log") || url.searchParams.has("linear"),
      view: await view.locator('button[aria-pressed="true"]').getAttribute("aria-label"),
      log: await pressed(logToggle),
      frontier: await pressed(frontier),
      saved: (await cookies())["graph-choices"],
    }
  }

  const fresh = await step(`open ${FIRST} on the scatter`, async () => {
    await page.goto("/")
    await settle()
    await openTab(FIRST)
    await pickView("Scatter")
    return state()
  })
  check(fresh.log === false, `${METRIC} opens linear`)
  check(fresh.frontier === false, "the frontier opens hidden")

  const set = await step(`log ${METRIC} and the frontier on ${FIRST}, then the quadrant`, async () => {
    await logToggle.click()
    await page.waitForTimeout(600)
    await frontier.click()
    await page.waitForTimeout(600)
    await pickView("Quadrant")
    return state()
  })
  const firstKey = Object.keys(set.saved ?? {})[0]
  const firstSaved = set.saved?.[firstKey] ?? {}
  check(firstSaved.view === "quadrant", "the view is saved for the tab")
  check(firstSaved.log?.[METRIC] === true, `log ${METRIC} is saved for the tab`)
  check(firstSaved.pareto === true, "the frontier is saved for the tab")

  const second = await step(`open ${SECOND}`, async () => {
    await openTab(SECOND)
    return state()
  })
  check(!second.logInLink && second.viewInLink == null, "a tab switch drops the last tab's choices from the link")
  check(second.view !== "Quadrant", `${SECOND} keeps its own view`)
  check(second.log !== true, `${SECOND} keeps ${METRIC} linear`)

  const round = await step("to Examples and back", async () => {
    await pages.getByRole("link", { name: "Examples" }).click()
    await page.waitForTimeout(1500)
    await pages.getByRole("link", { name: "Graphs" }).click()
    await settle()
    await openTab(FIRST)
    return state()
  })
  check(round.view === "Quadrant", `${FIRST} comes back on the quadrant`)
  check(round.log === true, `${FIRST} comes back with ${METRIC} on log`)

  const reloaded = await step("fresh load", async () => {
    await page.goto("/")
    await settle()
    await openTab(FIRST)
    return state()
  })
  check(reloaded.view === "Quadrant" && reloaded.log === true, "a fresh load keeps the tab's view and log")

  const share = await step("copy link", async () => {
    await page.getByRole("button", { name: "Share" }).click()
    await page.getByRole("menuitem", { name: /Copy link/ }).click()
    await page.waitForTimeout(400)
    await page.keyboard.press("Escape")
    return { copied: await page.evaluate(() => navigator.clipboard.readText()) }
  })
  const copied = new URL(share.copied).searchParams
  check(copied.get("view") === "quadrant", "the copied link names the view")
  check((copied.get("log") ?? "").includes(METRIC), `the copied link puts ${METRIC} on log`)

  const scatter = await step(`back to the scatter on ${FIRST}`, async () => {
    await pickView("Scatter")
    return state()
  })
  check(scatter.frontier === true, "the scatter draws the tab's frontier")

  const linkWins = await step("a link's choices win over the cookie", async () => {
    const url = new URL(page.url())
    url.searchParams.set("view", "scatter")
    url.searchParams.delete("log")
    url.searchParams.set("linear", JSON.stringify([METRIC]))
    await page.goto(url.pathname + url.search)
    await settle()
    return state()
  })
  check(linkWins.log === false, `the link keeps ${METRIC} linear`)
  check(
    linkWins.saved?.[firstKey]?.log?.[METRIC] === true,
    "opening a link leaves the saved choices alone",
  )

  return { firstKey }
}
