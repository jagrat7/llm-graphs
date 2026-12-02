// The 3D twin of point-card-link.mjs: hover a point, move onto its card, click the examples row.
// Needs posts for gpt-6-2-astra in the run (see point-card-link.mjs).
const center = (box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 })
export default async function ({ page, step, check }) {
  const row = page.locator('[data-chart-frame] a[href*="/examples"]').filter({ hasText: /examples/ })
  const shown = async () =>
    (await row.count()) > 0 &&
    (await row.first().evaluate((el) => Number(getComputedStyle(el.closest(".absolute")).opacity) > 0.5))
  const found = await step("hover a 3D point whose model has examples", async () => {
    await page.goto("/?x=cost&y=score&z=price&models=gpt-6-2-astra")
    await page.locator('[data-chart-frame="loaded"]').waitFor({ timeout: 60_000 })
    await page.waitForTimeout(2500)
    const box = await page.locator("canvas").boundingBox()
    for (let y = box.y + 10; y < box.y + box.height; y += 10) {
      for (let x = box.x + 10; x < box.x + box.width; x += 10) {
        await page.mouse.move(x, y)
        if (await shown()) return { x, y }
      }
    }
    return null
  })
  check(found, "a 3D point's card shows an examples row")
  const reached = await step("move onto the card's examples row", async () => {
    const target = center(await row.first().boundingBox())
    await page.mouse.move(target.x, target.y, { steps: 25 })
    return { shown: await shown() }
  })
  check(reached.shown, "the 3D card stays open on the way")
  const opened = await step("click it", async () => {
    await page.mouse.down()
    await page.mouse.up()
    await page.waitForURL(/\/examples/, { timeout: 10_000 })
    return { url: page.url() }
  })
  check(/examples/.test(opened.url), "examples page opened")
}
