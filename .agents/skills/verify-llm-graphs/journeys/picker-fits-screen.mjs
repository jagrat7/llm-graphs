/**
 * The models popover fits the screen while the window changes size under it (#201). Opens the
 * picker's full list at 700px, narrows the window to a phone and widens it back with the list
 * still open. At each size the page must stay as wide as the window, unzoomed, with the popover
 * inside it. Run it with `--phone` too: a phone zooms out to fit a page that grows wider than
 * the screen. Override the link with `QUERY`.
 */
const QUERY =
  process.env.QUERY ??
  '/?x=cost&y=score&log=["cost"]&models=["kimi-k3-1-pro","swe-2-1","gpt-6-2-astra"]'

const SIZES = [
  { width: 700, height: 900 },
  { width: 390, height: 844 },
  { width: 700, height: 900 },
]

export default async function pickerFitsScreen({ page, step, check }) {
  await page.setViewportSize(SIZES[0])
  await page.goto(encodeURI(QUERY))
  await page.locator('[data-chart-frame="loaded"]').waitFor({ timeout: 60_000 })
  await page.getByRole("button", { name: /^Models, / }).click()
  await page.getByRole("dialog", { name: "Models" }).waitFor()

  for (const [index, size] of SIZES.entries()) {
    const measured = await step(`${index + 1} at ${size.width}`, async () => {
      await page.setViewportSize(size)
      await page.waitForTimeout(1_000)
      return page.evaluate(() => {
        const popup = document.querySelector('[data-slot="popover-content"][data-open]')
        const box = popup?.getBoundingClientRect()
        return {
          innerWidth: window.innerWidth,
          pageWidth: document.documentElement.scrollWidth,
          zoom: Math.round(window.visualViewport.scale * 100) / 100,
          popover: box ? { left: Math.round(box.left), right: Math.round(box.right) } : null,
        }
      })
    })
    const at = `at ${size.width}px`
    check(measured.popover, `${at} the list stays open`)
    check(measured.innerWidth === size.width, `${at} the window lays out ${measured.innerWidth}px`)
    check(measured.zoom === 1, `${at} the page isn't zoomed out (${measured.zoom})`)
    check(measured.pageWidth <= size.width, `${at} the page is ${measured.pageWidth}px wide`)
    check(
      measured.popover.left >= 0 && measured.popover.right <= size.width,
      `${at} the popover sits inside the window: ${JSON.stringify(measured.popover)}`,
    )
  }
}
