/**
 * Vendor marks as a reader sees them, in light and dark: opens LINK (a chart link whose
 * `models` param picks one model per vendor) and captures the plot and the model chips.
 * `LINK='/?x=cost&y=score&ySource=…&models=…' llmg browse vendor-logos.mjs`.
 */
const LINK = process.env.LINK

export default async function vendorLogos({ page, step, check }) {
  check(LINK, "LINK names the chart to open")
  const frame = page.locator('[data-chart-frame="loaded"]')
  const logos = frame.locator('[data-slot="chart-plot"] rect[class*="chart-logo"]')

  const light = await step("light theme", async () => {
    await page.goto(LINK)
    await frame.waitFor({ timeout: 60_000 })
    await page.waitForTimeout(1500)
    return { logos: await logos.count() }
  })
  check(light.logos > 0, "the chart draws vendor logos")

  const dark = await step("dark theme", async () => {
    await page.getByRole("button", { name: "Switch to dark theme" }).click()
    await page.waitForTimeout(1500)
    return { logos: await logos.count() }
  })
  check(dark.logos === light.logos, `dark theme draws all ${light.logos} logos, got ${dark.logos}`)
}
