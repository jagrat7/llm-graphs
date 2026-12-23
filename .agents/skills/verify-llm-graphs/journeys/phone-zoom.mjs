// Checks a phone's page at the browser zooms Android's Chrome offers under Accessibility, which
// leave a 412px screen 275px wide at 150% and 206px at 200%. Every control must stay on screen,
// clear of its neighbours and answer its own tap: at 200% a tap on Axes once picked Quadrant, and
// the menu button was off the screen. Run it with --phone.

const WIDTHS = [275, 206]

export default async function ({ page, step, check }) {
  for (const width of WIDTHS) {
    const open = async (path) => {
      await page.setViewportSize({ width, height: Math.round((790 * width) / 412) })
      await page.goto(path)
    }

    await step(`toolbar-${width}`, async () => {
      for (const view of ["scatter", "quadrant"]) {
        await open(`/?x=cost&y=score&view=${view}`)
        await page.locator('[data-chart-frame="loaded"]').waitFor()
        const views = await page.getByRole("group", { name: "Chart view" }).getByRole("button").all()
        const boxes = await Promise.all(views.map((button) => button.boundingBox()))
        const axes = await page.getByRole("button", { name: "Axes" }).boundingBox()
        const right = Math.max(...boxes.map((box) => box.x + box.width))
        check(right <= axes.x, `the views end at ${right}, before Axes at ${axes.x}`)
        check(axes.x + axes.width <= width, "Axes is on screen")
      }

      await page.getByRole("button", { name: "Scatter" }).tap()
      await page.waitForURL(/view=scatter/)
      const { x, y, width: w, height: h } = await page.getByRole("button", { name: "Axes" }).boundingBox()
      await page.touchscreen.tap(x + w / 2, y + h / 2)
      await page.getByRole("dialog", { name: "Axes" }).waitFor()
      check(page.url().includes("view=scatter"), "a tap on Axes leaves the view alone")
    })

    for (const [name, path] of [["Graphs", "/"], ["Examples", "/examples"], ["Usage", "/usage"]]) {
      await step(`menu-${name.toLowerCase()}-${width}`, async () => {
        await open(path)
        await page.getByRole("contentinfo").locator("button").first().waitFor()
        // Anything wider than the screen widens every sheet with it, and their right side goes.
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
        const reach = await page.evaluate(() => document.documentElement.scrollWidth)
        check(wide <= 0 && reach <= width, `the page is ${reach}px wide on a ${width}px screen`)
        const button = page.getByRole("button", { name: `${name} menu` })
        const icon = await button.locator("svg").last().boundingBox()
        check(icon.x >= 0 && icon.x + icon.width <= width, `the menu icon is on screen (${icon.x} of ${width})`)
        await page.waitForTimeout(1500)
        await page.touchscreen.tap(icon.x + icon.width / 2, icon.y + icon.height / 2)
        await page.getByRole("dialog", { name: "Menu" }).waitFor()
      })
    }
  }
}
