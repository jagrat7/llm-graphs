/**
 * Midjourney on the Image tab: the Y-axis source menu offers the boards, a search for
 * "Midjourney" finds what the picker has, and with BudgetPixel Arena (the one board that ranks
 * Midjourney) it's plotted against generation time. `BEFORE=1` only looks, for a
 * revision without BudgetPixel.
 */
const BEFORE = process.env.BEFORE === "1"

export default async function midjourneyImage({ page, step, check }) {
  const frame = page.locator('[data-chart-frame="loaded"]')
  const loaded = () => frame.waitFor({ timeout: 60_000 })
  const search = page.getByRole("combobox", { name: "Models", exact: true })
  const marks = frame.locator(
    '[data-slot="chart-plot"] .ts-chart__marks :is(circle, rect[class*="chart-logo"])',
  )

  const menu = await step("image y-axis sources", async () => {
    await page.goto("/?x=cost&y=score&ySource=artificialAnalysisImage")
    await loaded()
    await page.getByRole("combobox", { name: "Y-axis data source" }).click()
    await page.getByRole("option").first().waitFor()
    return { options: (await page.getByRole("option").allTextContents()).map((s) => s.trim()) }
  })
  check(menu.options.includes("BudgetPixel Arena") !== BEFORE, "BudgetPixel Arena on the menu")
  await page.keyboard.press("Escape")

  const url = BEFORE
    ? "/?x=duration&y=score&ySource=designArena&view=scatter"
    : "/?x=duration&y=score&ySource=budgetPixelArena&view=scatter"
  const found = await step("search midjourney", async () => {
    await page.goto(url)
    await loaded()
    await search.click()
    await search.fill("Midjourney")
    await page.waitForTimeout(800)
    return { options: (await page.getByRole("option").allTextContents()).map((s) => s.trim()) }
  })
  const hit = found.options.some((name) => /midjourney/i.test(name))
  check(hit !== BEFORE, `search finds Midjourney: ${JSON.stringify(found.options)}`)
  if (BEFORE) return

  const picked = await step("midjourney is plotted", async () => {
    const option = page.getByRole("option", { name: /Midjourney V8\.2/ }).first()
    // It opens among the board's strongest models; pick it only if it isn't already.
    if (!/Remove/.test(await option.textContent())) await option.click()
    await page.keyboard.press("Escape")
    await loaded()
    await page.waitForTimeout(1500)
    return { url: page.url(), marks: await marks.count() }
  })
  check(picked.marks > 0, "the chart draws points")

  const tip = await step("hover midjourney", async () => {
    // Midjourney is the slowest model on the board, so its mark is the rightmost.
    const boxes = await Promise.all((await marks.all()).map((mark) => mark.boundingBox()))
    const box = boxes.reduce((right, next) => (next.x > right.x ? next : right))
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    const tooltip = page.locator(".ts-chart-tooltip").filter({ hasText: "Midjourney" })
    await tooltip.first().waitFor({ timeout: 5_000 })
    return { text: (await tooltip.first().textContent()).trim().slice(0, 400) }
  })
  check(/BudgetPixel|BP/.test(tip.text), `tooltip credits BudgetPixel: ${tip.text}`)
}
