/**
 * The category chips on all three pages: a plain click opens one alone, Shift-click adds one,
 * and a click on an open chip (its X) closes it. On Graphs the chart follows the last chip
 * picked and the Y benchmark menu offers every open chip's benchmarks; quick plain picks show
 * the Shift hint. On Examples each open chip shows its section, and on Usage its board.
 */
const chipsIn = (href) => {
  const raw = new URL(href).searchParams.get("category")
  if (raw == null) return null
  try {
    return JSON.parse(raw)
  } catch {
    return [raw]
  }
}

export default async function categoryChips({ page, step, check }) {
  const frame = page.locator('[data-chart-frame="loaded"]')
  const graphs = page.getByRole("navigation", { name: "Graphs by category" })
  const settle = async () => {
    await frame.waitFor({ timeout: 60_000 })
    await page.waitForTimeout(900)
  }
  const open = (nav) =>
    nav.locator("[data-open]").evaluateAll((chips) => chips.map((chip) => chip.dataset.category))
  const shown = () =>
    graphs.locator('[aria-current="page"]').getAttribute("data-category").catch(() => null)

  const first = await step("land on coding", async () => {
    await page.goto("/")
    await settle()
    return { url: page.url(), open: await open(graphs), shown: await shown() }
  })
  check(first.open.join() === "coding", `only coding open: ${first.open}`)

  const added = await step("shift-click image", async () => {
    await graphs.locator('[data-category="image"]').click({ modifiers: ["Shift"] })
    await settle()
    return {
      url: page.url(),
      chips: chipsIn(page.url()),
      open: await open(graphs),
      shown: await shown(),
      pages: page.context().pages().length,
    }
  })
  check(added.pages === 1, "Shift-click opened no new window")
  check(added.open.sort().join() === "coding,image", `coding and image open: ${added.open}`)
  check(added.shown === "image", `the chart follows image: ${added.shown}`)
  check(added.chips?.join() === "coding,image", `the link lists both: ${added.chips}`)

  const menu = await step("open the Y benchmark menu", async () => {
    await page.getByRole("combobox", { name: "Y-axis data source" }).click()
    await page.waitForTimeout(400)
    const categories = await page
      .locator('[data-axis="Y"][data-source-category]')
      .evaluateAll((options) => [...new Set(options.map((o) => o.dataset.sourceCategory))])
    await page.keyboard.press("Escape")
    return { categories }
  })
  check(
    menu.categories.includes("coding") && menu.categories.includes("image"),
    `Y offers both chips' benchmarks: ${menu.categories}`,
  )
  check(
    menu.categories.every((category) => ["coding", "image"].includes(category)),
    `and only theirs: ${menu.categories}`,
  )

  const switched = await step("pick a coding benchmark from the Y menu", async () => {
    await page.getByRole("combobox", { name: "Y-axis data source" }).click()
    await page.waitForTimeout(400)
    await page.locator('[data-axis="Y"][data-source-category="coding"]').first().click()
    await settle()
    return {
      url: page.url(),
      models: new URL(page.url()).searchParams.get("models"),
      open: await open(graphs),
      shown: await shown(),
      marks: await page.locator(".ts-chart__marks [data-ts-key]").count(),
    }
  })
  check(switched.shown === "coding", `the chart moved to coding: ${switched.shown}`)
  check(switched.open.sort().join() === "coding,image", `both stay open: ${switched.open}`)
  check(switched.models == null || switched.marks > 0, "coding draws models, not image's")

  const swapped = await step("swap the axes", async () => {
    await page.getByRole("button", { name: "Swap the X and Y axes" }).click()
    await settle()
    return { url: page.url(), open: await open(graphs), shown: await shown() }
  })
  check(swapped.open.sort().join() === "coding,image", `chips stay open: ${swapped.open}`)
  check(swapped.shown == null, `no chip is the chart's: ${swapped.shown}`)

  await step("swap back", async () => {
    await page.getByRole("button", { name: "Swap the X and Y axes" }).click()
    await settle()
    return { open: await open(graphs), shown: await shown() }
  })

  const closed = await step("close image with its X", async () => {
    await graphs.locator('[data-category="image"]').click()
    await settle()
    return { url: page.url(), open: await open(graphs), shown: await shown() }
  })
  check(closed.open.join() === "coding", `coding left open: ${closed.open}`)
  check(closed.shown === "coding", `the chart moved back to coding: ${closed.shown}`)

  const none = await step("close coding too", async () => {
    await graphs.locator('[data-category="coding"]').click()
    await page.waitForTimeout(900)
    return { url: page.url(), open: await open(graphs), chips: chipsIn(page.url()) }
  })
  check(none.open.length === 0, `no chip open: ${none.open}`)
  check(Array.isArray(none.chips) && none.chips.length === 0, "the link lists none")

  const hint = await step("pick three chips quickly without Shift", async () => {
    for (const key of ["video", "image", "coding"]) {
      await graphs.locator(`[data-category="${key}"]`).click()
      await page.waitForTimeout(250)
    }
    const status = page.locator('[role="status"]').filter({ hasText: "Shift" })
    await status.waitFor({ timeout: 2000 })
    const text = await status.textContent()
    await page.waitForTimeout(4600)
    return { text, open: await open(graphs), left: await status.count() }
  })
  check(hint.left === 0, "the hint went away after its time")
  check(hint.text.includes("Shift"), "the Shift hint shows")
  check(hint.open.length === 1, `each plain pick replaced the last: ${hint.open}`)

  const examplesNav = page.getByRole("navigation", { name: "Examples by category" })
  const examples = await step("examples: open two chips", async () => {
    await page.goto("/examples")
    await examplesNav.waitFor()
    await page.waitForTimeout(600)
    const keys = await examplesNav
      .locator("a[data-category]")
      .evaluateAll((chips) => chips.slice(0, 2).map((chip) => chip.dataset.category))
    await examplesNav.locator(`[data-category="${keys[0]}"]`).click()
    await page.waitForTimeout(600)
    await examplesNav.locator(`[data-category="${keys[1]}"]`).click({ modifiers: ["Shift"] })
    await page.waitForTimeout(900)
    const sections = await page
      .locator("section[aria-labelledby^='examples-']")
      .evaluateAll((all) => all.map((section) => section.id))
    return { keys, sections, open: await open(examplesNav), chips: chipsIn(page.url()) }
  })
  check(
    examples.sections.sort().join() === [...examples.keys].sort().join(),
    `a section per open chip: ${examples.sections} vs ${examples.keys}`,
  )

  const usageNav = page.getByRole("navigation", { name: "Usage by category" })
  const usage = await step("usage: open two chips", async () => {
    await page.goto("/usage")
    await usageNav.waitFor()
    await page.waitForTimeout(600)
    const keys = await usageNav
      .locator("a[data-category]")
      .evaluateAll((chips) => chips.slice(0, 2).map((chip) => chip.dataset.category))
    await usageNav.locator(`[data-category="${keys[0]}"]`).click()
    await page.waitForTimeout(600)
    await usageNav.locator(`[data-category="${keys[1]}"]`).click({ modifiers: ["Shift"] })
    await page.waitForTimeout(900)
    const boards = await page.locator("main section[aria-label^='Share of']").count()
    return { keys, boards, open: await open(usageNav), chips: chipsIn(page.url()) }
  })
  check(usage.keys.length < 2 || usage.open.length === 2, `two usage chips open: ${usage.open}`)
  check(usage.keys.length < 2 || usage.boards === 2, `a board per open chip: ${usage.boards}`)
}
