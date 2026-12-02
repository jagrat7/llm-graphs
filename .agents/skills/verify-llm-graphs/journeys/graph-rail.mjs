/** The thumbnail rail beside the chart: one thumbnail per X a category's score is drawn against. */
export default async function graphRail({ page, step, check }) {
  const loaded = () => page.locator('[data-chart-frame="loaded"]').waitFor({ timeout: 60_000 })
  const rail = page.getByRole("navigation", { name: "Graphs in this category" })
  const thumbs = rail.getByRole("button")
  const names = async () =>
    Promise.all((await thumbs.all()).map((thumb) => thumb.getAttribute("aria-label")))
  const pressed = () => rail.getByRole("button", { pressed: true }).getAttribute("aria-label")
  const dots = async () =>
    Promise.all((await thumbs.all()).map((thumb) => thumb.locator("span[style]").count()))

  const coding = await step("coding graph shows its rail", async () => {
    await page.goto("/?x=cost&y=score")
    await loaded()
    await rail.waitFor()
    return { names: await names(), pressed: await pressed(), dots: await dots() }
  })
  check(coding.names.length >= 2, `rail offers at least two graphs, got ${coding.names.length}`)
  check(/vs Task cost/.test(coding.pressed), `task cost thumbnail is pressed, got ${coding.pressed}`)
  check(
    coding.dots.every((count) => count > 0),
    `every thumbnail plots the picks: ${coding.dots}`,
  )

  const switched = await step("pick the second thumbnail", async () => {
    const target = thumbs.nth(1)
    const label = await target.getAttribute("aria-label")
    await target.click()
    await page.waitForURL((url) => url.searchParams.get("x") !== "cost")
    await loaded()
    return { label, x: new URL(page.url()).searchParams.get("x"), pressed: await pressed() }
  })
  check(switched.pressed === switched.label, "the clicked thumbnail is now pressed")
  check(switched.x !== "cost", `X axis changed, now ${switched.x}`)

  const dark = await step("dark theme", async () => {
    await page.getByRole("button", { name: "Switch to dark theme" }).click()
    return { names: await names() }
  })
  check(dark.names.length === coding.names.length, "rail survives the theme switch")

  const cube = await step("3D chart hides the rail", async () => {
    await page.goto("/?x=cost&y=score&z=price")
    await page.locator('[data-chart-frame="loaded"]').waitFor({ timeout: 60_000 })
    return { rail: await rail.count() }
  })
  check(cube.rail === 0, "no rail on the 3D chart")

  const phone = await step("phone puts the rail under the chart", async () => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto("/?x=cost&y=score")
    await loaded()
    await rail.waitFor()
    const chart = await page.locator('[data-chart-frame="loaded"]').boundingBox()
    const box = await rail.boundingBox()
    await rail.scrollIntoViewIfNeeded()
    return {
      below: box.y >= chart.y + chart.height,
      overflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
    }
  })
  check(phone.below, "rail sits under the chart on a phone")
  check(!phone.overflow, "page does not scroll sideways on a phone")
}
