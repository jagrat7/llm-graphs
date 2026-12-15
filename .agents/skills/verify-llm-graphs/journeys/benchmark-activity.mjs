/** Check the live footer without assuming which publishers are available today. */
export default async function ({ page, step, check }) {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    const trigger = page.getByRole("button", { name: /^Benchmark activity/ })
    const popover = page.locator('[data-slot="popover-content"]').filter({ hasText: "Benchmark activity" })

    await step(`chart-${width}`, async () => {
      await page.goto("/")
      await page.locator('[data-chart-frame="loaded"]').waitFor()
      await trigger.scrollIntoViewIfNeeded()
      check(!(await popover.isVisible()), "The chart starts with activity closed")
    })

    await step(`activity-${width}`, async () => {
      if (width === 390) await trigger.click()
      else await trigger.hover()
      await popover.locator("li p").first().waitFor({ state: "visible" })
      await popover.getByText("Checked", { exact: true }).waitFor()
      await popover.evaluate((node) => Promise.all(node.getAnimations().map((item) => item.finished)))
      const box = await popover.boundingBox()
      check(box.x >= 0 && box.x + box.width <= width && box.y >= 0, "Activity fits the viewport")
      check(
        await popover.locator("ul").evaluate((list) => list.scrollWidth === list.clientWidth),
        "The list needs no horizontal scrolling",
      )
      return { box, sources: await popover.locator("li").count() }
    })
    await page.keyboard.press("Escape")
    await page.mouse.move(0, 0)
  }
}
