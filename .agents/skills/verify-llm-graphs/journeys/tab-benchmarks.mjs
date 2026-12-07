/**
 * On a graph tab, the Y axis's data source offers only that tab's benchmarks, so picking one
 * keeps the chart on the tab. Opens the tab named by TAB (its chip label), opens the Y source
 * menu, picks the last benchmark it offers and checks the tab stays lit. `BEFORE=1` only takes
 * the pictures.
 */
const TAB = process.env.TAB ?? "Video"
const BEFORE = process.env.BEFORE === "1"

export default async function tabBenchmarks({ page, step, check }) {
  const tabs = page.getByRole("navigation", { name: "Graphs by category" })
  const ySource = page.getByRole("combobox", { name: "Y-axis data source" })
  const activeTab = () => tabs.locator('[aria-current="page"]').getAttribute("data-category")

  const opened = await step(`open the ${TAB} tab's Y benchmarks`, async () => {
    await page.goto("/")
    await page.locator('[data-chart-frame="loaded"]').waitFor({ timeout: 60_000 })
    await tabs.getByRole("link", { name: TAB, exact: true }).click()
    await page.locator('[data-chart-frame="loaded"]').waitFor({ timeout: 60_000 })
    await page.waitForTimeout(900)
    const tab = await activeTab()
    if ((await ySource.count()) === 0) return { tab, options: [] }
    await ySource.click()
    await page.getByRole("option").first().waitFor()
    return { tab, options: await page.getByRole("option").allTextContents() }
  })
  if (BEFORE) return

  check(opened.options.length > 1, `the tab offers a choice: ${opened.options}`)

  const picked = await step("pick the last benchmark offered", async () => {
    await page.getByRole("option").last().click()
    await page.waitForTimeout(1200)
    return { tab: await activeTab(), url: page.url(), options: opened.options }
  })
  check(picked.tab === opened.tab, `the chart stays on ${opened.tab}, not ${picked.tab}`)
}
