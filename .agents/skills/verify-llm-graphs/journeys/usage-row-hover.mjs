/**
 * Hovering a row on the Usage page, under API usage and under Mentions, only highlights it: no
 * floating card opens beside the list. A click still opens the row's facts and chart under it.
 * `BEFORE=1` only takes the pictures, for a revision that still has the hover card.
 */
const BEFORE = process.env.BEFORE === "1"

export default async function usageRowHover({ page, step, check }) {
  const rows = page.locator("main ol > li")
  const card = page.locator('[data-slot="hover-card-content"]')
  const measure = page.getByRole("group", { name: "Measure" })
  const pressed = (label) => measure.getByRole("button", { name: label }).getAttribute("aria-pressed")

  /**
   * A hover made before the page hydrates does nothing, so wait for the list to be live. Mentions
   * come from hundreds of searches made in the background, so a fresh server needs a while.
   */
  const open = async (link, label) => {
    for (let attempt = 0; attempt < 20; attempt++) {
      await page.goto(link)
      await rows.first().waitFor({ timeout: 60_000 })
      await page.waitForLoadState("networkidle").catch(() => {})
      await page.waitForTimeout(800)
      if ((await pressed(label)) === "true") return
      await page.waitForTimeout(10_000)
    }
  }
  const hover = async (index) => {
    await page.mouse.move(0, 0)
    await rows.nth(index).locator("button").first().hover()
    await page.waitForTimeout(700)
    return {
      row: await rows.nth(index).locator("button").first().getAttribute("aria-label"),
      cards: await card.count(),
    }
  }

  for (const [label, link] of [
    ["API usage", "/usage"],
    ["Mentions", "/usage?measure=mentions"],
  ]) {
    const hovered = await step(`hover a row under ${label}`, async () => {
      await open(link, label)
      return { url: page.url(), on: await pressed(label), rows: await rows.count(), ...(await hover(1)) }
    })
    check(hovered.on === "true", `${label} is on`)
    check(hovered.rows > 1, `${label} lists rows`)
    if (!BEFORE) check(hovered.cards === 0, `no card opens on hover under ${label}`)
  }

  if (BEFORE) return

  const clicked = await step("a click opens the row's detail", async () => {
    await open("/usage", "API usage")
    const button = rows.nth(1).locator("button").first()
    for (let attempt = 0; attempt < 8; attempt++) {
      await button.click()
      if ((await button.getAttribute("aria-expanded")) === "true") break
      await page.waitForTimeout(400)
    }
    await page.waitForTimeout(600)
    return {
      expanded: await button.getAttribute("aria-expanded"),
      chart: await rows.nth(1).locator("svg").count(),
      cards: await card.count(),
    }
  })
  check(clicked.expanded === "true", "the clicked row opens")
  check(clicked.chart > 0, "the open row draws its chart")
  check(clicked.cards === 0, "no card opens beside the open row")
}
