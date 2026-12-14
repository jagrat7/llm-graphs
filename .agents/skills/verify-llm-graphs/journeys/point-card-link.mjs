// A reader hovers a point, moves the mouse onto its card and clicks the examples row, the way
// anyone would. Needs posts for MODEL (default gpt-6-2-astra): a fresh run keeps them in memory,
// so first send them to the run's own MCP (`submit_posts` with `from: "user"` and `category`).

const MODEL = process.env.MODEL ?? "gpt-6-2-astra"
const OTHER = process.env.OTHER ?? "claude-fable-5-2"

const center = (box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 })

async function hoverPointWithExamples(page) {
  const card = page.locator(".ts-chart-tooltip")
  const marks = page.locator(".ts-chart__marks circle, rect[class*=chart-logo]")
  for (const mark of await marks.all()) {
    const box = await mark.boundingBox()
    if (!box) continue
    const spot = center(box)
    await page.mouse.move(spot.x, spot.y)
    const row = card.getByRole("link", { name: /examples/ })
    if (await row.isVisible().catch(() => false)) return { spot, row, card }
  }
  return null
}

export default async function ({ page, step, check }) {
  const loaded = () => page.locator('[data-chart-frame="loaded"]').waitFor({ timeout: 60_000 })

  const found = await step("hover a point whose model has examples", async () => {
    await page.goto(`/?x=cost&y=score&models=${MODEL}&models=${OTHER}`)
    await loaded()
    const hit = await hoverPointWithExamples(page)
    return hit && { spot: hit.spot, text: (await hit.row.textContent()).trim() }
  })
  check(found, "a hovered point's card shows an examples row")

  const reached = await step("move the mouse onto the card's examples row", async () => {
    const row = page.locator(".ts-chart-tooltip").getByRole("link", { name: /examples/ })
    const target = center(await row.boundingBox())
    await page.mouse.move(target.x, target.y, { steps: 25 })
    return { visible: await row.isVisible() }
  })
  check(reached.visible, "the card stays open while the mouse travels onto it")

  const opened = await step("click the examples row", async () => {
    await page.mouse.down()
    await page.mouse.up()
    await page.waitForURL(/\/examples/, { timeout: 10_000 })
    const url = new URL(page.url())
    return { path: url.pathname, models: url.searchParams.getAll("models").flatMap((value) => JSON.parse(value)) }
  })
  check(opened.models.includes(MODEL), `examples page opens on ${MODEL}`)

  const away = await step("hover the point, then move away from the card", async () => {
    await page.goBack()
    await loaded()
    const hit = await hoverPointWithExamples(page)
    check(hit, "the point's card shows again")
    const plot = await page.locator('[data-chart-frame="loaded"]').boundingBox()
    await page.mouse.move(plot.x + 40, plot.y + plot.height - 40, { steps: 10 })
    await page.waitForTimeout(400)
    return { cardVisible: await page.locator(".ts-chart-tooltip").getByRole("link").isVisible().catch(() => false) }
  })
  check(!away.cardVisible, "the card closes when the mouse leaves for elsewhere")

  const next = await step("hover another point after that", async () => {
    const hit = await hoverPointWithExamples(page)
    return { shown: hit != null }
  })
  check(next.shown, "hovering still works after the card closed")
}
