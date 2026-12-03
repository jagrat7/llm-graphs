/**
 * The view a reader picks on a graph tab is remembered for that tab, in the `chart-views`
 * cookie. Picks Quadrant on one tab and Bars on another, checks each tab reopens on its own
 * view with no `view` in the link, that a fresh page load still does, that a link's `view`
 * wins over the cookie, and that Copy link carries the view on screen. Name the tabs with
 * FIRST and SECOND (their chip labels), e.g. `FIRST=Coding SECOND=Puzzles`.
 */
const FIRST = process.env.FIRST ?? "Coding"
const SECOND = process.env.SECOND ?? "Puzzles"

export default async function savedChartView({ page, step, check, cookies }) {
  const frame = page.locator('[data-chart-frame="loaded"]')
  const view = page.getByRole("group", { name: "Chart view" })
  const tabs = page.getByRole("navigation", { name: "Graphs by category" })

  const settle = async () => {
    await frame.waitFor({ timeout: 60_000 })
    await page.waitForTimeout(900)
  }
  const pressed = async () =>
    (await view.locator('button[aria-pressed="true"]').getAttribute("aria-label")) ?? null
  const viewInLink = () => new URL(page.url()).searchParams.get("view")
  const openTab = async (label) => {
    await tabs.getByRole("link", { name: label, exact: true }).click()
    await settle()
  }
  const state = async () => ({
    url: page.url(),
    viewInLink: viewInLink(),
    pressed: await pressed(),
    saved: (await cookies())["chart-views"],
  })

  const first = await step(`open ${FIRST}`, async () => {
    await page.goto("/")
    await settle()
    await openTab(FIRST)
    return state()
  })
  check(first.saved == null, "a fresh reader has no saved views")
  const firstDefault = first.pressed
  const firstPick = firstDefault === "Quadrant" ? "Bars" : "Quadrant"

  const picked = await step(`pick ${firstPick} on ${FIRST}`, async () => {
    await view.getByRole("button", { name: firstPick }).click()
    await page.waitForTimeout(900)
    return state()
  })
  check(picked.pressed === firstPick, "the switch shows the pick")
  check(picked.viewInLink === firstPick.toLowerCase(), "the pick is in the link")
  check(Object.values(picked.saved ?? {}).length === 1, "the pick is saved for one tab")

  const second = await step(`open ${SECOND}`, async () => {
    await openTab(SECOND)
    return state()
  })
  check(second.viewInLink == null, "a tab switch drops the last tab's view from the link")
  const secondPick = second.pressed === "Bars" ? "Scatter" : "Bars"

  const secondPicked = await step(`pick ${secondPick} on ${SECOND}`, async () => {
    await view.getByRole("button", { name: secondPick }).click()
    await page.waitForTimeout(900)
    return state()
  })
  check(Object.values(secondPicked.saved ?? {}).length === 2, "both tabs' views share one cookie")

  const back = await step(`back to ${FIRST}`, async () => {
    await openTab(FIRST)
    return state()
  })
  check(back.viewInLink == null, "the tab's link names no view")
  check(back.pressed === firstPick, `${FIRST} reopens on ${firstPick}`)

  const reloaded = await step("fresh load with no view in the link", async () => {
    await page.goto("/")
    await settle()
    await openTab(SECOND)
    const onSecond = await pressed()
    await openTab(FIRST)
    return { ...(await state()), onSecond }
  })
  check(reloaded.onSecond === secondPick, `${SECOND} still opens on ${secondPick} after a reload`)
  check(reloaded.pressed === firstPick, `${FIRST} still opens on ${firstPick} after a reload`)

  const share = await step("copy link carries the saved view", async () => {
    await page.getByRole("button", { name: "Share" }).click()
    await page.getByRole("menuitem", { name: /Copy link/ }).click()
    await page.waitForTimeout(400)
    await page.keyboard.press("Escape")
    return { copied: await page.evaluate(() => navigator.clipboard.readText()) }
  })
  check(
    new URL(share.copied).searchParams.get("view") === firstPick.toLowerCase(),
    "the copied link names the view on screen",
  )

  const linkWins = await step("a link's view wins over the cookie", async () => {
    const url = new URL(page.url())
    url.searchParams.set("view", "scatter")
    await page.goto(url.pathname + url.search)
    await settle()
    return state()
  })
  check(linkWins.pressed === "Scatter", "the link's view is drawn")
  check(
    Object.values(linkWins.saved ?? {}).includes(firstPick.toLowerCase()),
    "opening a link leaves the saved view alone",
  )

  return { firstDefault, firstPick, secondDefault: second.pressed, secondPick }
}
