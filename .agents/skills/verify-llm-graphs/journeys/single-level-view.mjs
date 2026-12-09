/**
 * A graph with no reasoning levels, one point per model, opens on the quadrant or bar view at
 * random rather than the scatter, keeps that view while the page stays open, and gives way to
 * the view saved for the tab in the graph-choices cookie. Opens TAB (a chip label, Video by
 * default) on ROLLS fresh loads, saves the scatter there and reloads, then checks a coding
 * chart, whose models have reasoning levels, still opens on the scatter or bars.
 */
const TAB = process.env.TAB ?? "Video"
const ROLLS = Number(process.env.ROLLS ?? 6)

export default async function singleLevelView({ page, context, step, check }) {
  const frame = page.locator('[data-chart-frame="loaded"]')
  const view = page.getByRole("group", { name: "Chart view" })
  const tabs = page.getByRole("navigation", { name: "Graphs by category" })

  const settle = async () => {
    await frame.waitFor({ timeout: 60_000 })
    await page.waitForTimeout(900)
  }
  // Read from the page: the runner's cookie jar lookup misses cookies the page sets itself.
  const savedChoices = () =>
    page.evaluate(() => {
      const raw = document.cookie.match(/(?:^|; )graph-choices=([^;]*)/)?.[1]
      return raw == null ? null : JSON.parse(decodeURIComponent(raw))
    })
  const shown = () => view.locator('button[aria-pressed="true"]').getAttribute("aria-label")
  const openTab = async (label) => {
    await tabs.getByRole("link", { name: label, exact: true }).click()
    await settle()
  }

  const seen = []
  for (let roll = 1; roll <= ROLLS; roll++) {
    const result = await step(`${TAB.toLowerCase()} load ${roll}`, async () => {
      await context.clearCookies()
      await page.goto("/")
      await settle()
      await openTab(TAB)
      return { url: page.url(), view: await shown(), viewInLink: new URL(page.url()).searchParams.get("view") }
    })
    check(["Bars", "Quadrant"].includes(result.view), `${TAB} opens on bars or quadrants, got ${result.view}`)
    check(result.viewInLink == null, "the rolled view is not written into the link")
    seen.push(result.view)
  }

  const kept = await step(`${TAB.toLowerCase()} again after another tab`, async () => {
    const before = await shown()
    await openTab("Coding")
    await openTab(TAB)
    return { before, after: await shown() }
  })
  check(kept.before === kept.after, "the roll holds for the rest of the page load")

  // The scatter is never rolled, so it holding across fresh loads proves the cookie wins.
  await step(`pick the scatter on ${TAB}`, async () => {
    await view.getByRole("button", { name: "Scatter" }).click()
    await page.waitForTimeout(900)
    return { view: await shown(), saved: await savedChoices() }
  })
  for (let load = 1; load <= 3; load++) {
    const saved = await step(`${TAB.toLowerCase()} reload ${load} with its saved view`, async () => {
      await page.goto("/")
      await settle()
      await openTab(TAB)
      return { url: page.url(), view: await shown(), saved: await savedChoices() }
    })
    check(
      Object.values(saved.saved ?? {}).some((choices) => choices.view === "scatter"),
      "the tab's scatter is saved in graph-choices",
    )
    check(saved.url.includes("view=") === false, "the link names no view")
    check(saved.view === "Scatter", `the saved scatter wins over the roll, got ${saved.view}`)
  }

  const coding = await step("coding keeps its usual view", async () => {
    await context.clearCookies()
    await page.goto("/")
    await settle()
    await openTab("Coding")
    return { view: await shown() }
  })
  check(["Scatter", "Bars"].includes(coding.view), `Coding opens as before, got ${coding.view}`)

  return { seen }
}
