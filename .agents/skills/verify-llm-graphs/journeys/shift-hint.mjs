/**
 * The Shift hint over the Graphs chips: two quick plain picks pass without it, a third shows it,
 * its X closes it, and it stays gone after a reload however quickly the chips are picked.
 */
export default async function shiftHint({ page, step, check }) {
  const graphs = page.getByRole("navigation", { name: "Graphs by category" })
  const status = page.locator('[role="status"]').filter({ hasText: "Shift" })
  const pickQuickly = async (keys) => {
    for (const key of keys) {
      await graphs.locator(`[data-category="${key}"]`).click()
      await page.waitForTimeout(250)
    }
  }
  const land = async () => {
    await page.goto("/")
    await page.locator('[data-chart-frame="loaded"]').waitFor({ timeout: 60_000 })
    await page.waitForTimeout(900)
  }

  const two = await step("two quick picks", async () => {
    await land()
    await pickQuickly(["video", "image"])
    await page.waitForTimeout(400)
    return { shown: await status.count() }
  })
  check(two.shown === 0, "two quick picks show no hint")

  const three = await step("a third quick pick", async () => {
    await pickQuickly(["coding"])
    await status.waitFor({ timeout: 2000 })
    return { text: await status.textContent() }
  })
  check(three.text.includes("Shift"), "the third quick pick shows the hint")

  const closed = await step("close it with its X", async () => {
    await page.getByRole("button", { name: "Don't show this again" }).click()
    await page.waitForTimeout(300)
    return { shown: await status.count() }
  })
  check(closed.shown === 0, "the X closes the hint")

  const later = await step("reload and pick quickly again", async () => {
    await land()
    await pickQuickly(["video", "image", "coding", "video"])
    await page.waitForTimeout(400)
    return { shown: await status.count() }
  })
  check(later.shown === 0, "the hint never returns once closed")
}
