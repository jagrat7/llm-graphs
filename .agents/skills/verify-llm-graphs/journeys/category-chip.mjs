/**
 * One subject's chip in the "Graphs by category" row, before and after it goes live. Name it
 * with CHIP (its label). With EXPECT=soon it proves the chip is the disabled "soon" one; with
 * EXPECT=live (the default) it opens the chip, checks the chart lands on SOURCE with points and
 * vendor logos, and captures it in light, dark and on a phone:
 * `CHIP='Text to speech' SOURCE=designArenaTts llmg browse category-chip.mjs`.
 */
const CHIP = process.env.CHIP ?? "Image"
const EXPECT = process.env.EXPECT ?? "live"
const SOURCE = process.env.SOURCE ?? "designArena"

export default async function categoryChip({ page, step, check }) {
  const frame = page.locator('[data-chart-frame="loaded"]')
  const loaded = () => frame.waitFor({ timeout: 60_000 })
  const row = page.getByRole("navigation", { name: "Graphs by category" })
  const chip = row.locator(":scope > *").filter({ hasText: CHIP })
  const marks = frame.locator(
    '[data-slot="chart-plot"] .ts-chart__marks :is(circle, rect[class*="chart-logo"])',
  )
  const logos = frame.locator('[data-slot="chart-plot"] .ts-chart__marks rect[class*="chart-logo"]')
  const settled = async () => {
    await marks.first().waitFor()
    let last = -1
    for (let count = await marks.count(); count !== last; count = await marks.count()) {
      last = count
      await page.waitForTimeout(750)
    }
    return last
  }
  const describe = async () => ({
    text: (await chip.first().textContent()).trim(),
    tag: await chip.first().evaluate((node) => node.tagName),
    disabled: await chip.first().getAttribute("aria-disabled"),
    current: await chip.first().getAttribute("aria-current"),
  })
  const showChip = () =>
    chip.first().evaluate((node) => {
      const nav = node.parentElement
      nav.scrollLeft = node.offsetLeft - (nav.clientWidth - node.offsetWidth) / 2
    })

  const desktop = await step(`desktop row shows ${CHIP}`, async () => {
    await page.goto("/")
    await loaded()
    await showChip()
    return describe()
  })

  if (EXPECT === "soon") {
    check(desktop.disabled === "true", `${CHIP} is disabled`)
    check(desktop.text.includes("soon"), `${CHIP} is marked soon`)
    await step(`phone row shows ${CHIP}`, async () => {
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto("/")
      await loaded()
      await showChip()
      return describe()
    })
    return
  }

  check(desktop.tag === "A" && desktop.disabled == null, `${CHIP} is a live link`)
  check(!desktop.text.includes("soon"), `${CHIP} is no longer marked soon`)

  const opened = await step(`open ${CHIP}`, async () => {
    await chip.first().click()
    await page.waitForURL(new RegExp(`ySource=${SOURCE}\\b`))
    await loaded()
    return {
      url: page.url(),
      marks: await settled(),
      logos: await logos.count(),
      chip: await describe(),
      x: await page.getByRole("combobox", { name: "X-axis metric" }).textContent(),
      y: await page.getByRole("combobox", { name: "Y-axis metric" }).textContent(),
    }
  })
  check(opened.marks >= 2, `the chart draws points, got ${opened.marks}`)
  check(opened.logos > 0, "vendor logos are drawn")
  check(opened.chip.current === "page", `${CHIP} is the current chip`)

  await step("dark theme", async () => {
    await page.getByRole("button", { name: "Switch to dark theme" }).click()
    // Let the theme's wipe finish before the screenshot.
    await page.waitForTimeout(2_000)
    return { logos: await logos.count() }
  })

  const phone = await step(`phone: ${CHIP} chart`, async () => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(new URL(opened.url).pathname + new URL(opened.url).search)
    await loaded()
    return {
      marks: await settled(),
      chip: await describe(),
      overflow: await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    }
  })
  check(phone.marks >= 2, "the phone chart draws points")
  check(phone.chip.current === "page", `${CHIP} is current on a phone`)
  check(phone.overflow <= 0, `no horizontal page overflow on a phone, got ${phone.overflow}px`)
}
