/**
 * The phone menu: one header button opens a sheet with the pages, Settings, the theme and the
 * footer's links. Checks every row is big enough to tap, that a page closes it, that Graphs still
 * restores the last graph, that a dialog replaces it and hands focus back to the button, and that
 * the switch and the `d` key share one theme. Run it with `--phone`, and with `W` for another width.
 */
const DIALOGS = [
  ["Settings", "Settings"],
  ["Sources", "Benchmark sources"],
  ["Feedback", "Feedback"],
]

export default async function phoneMenu({ page, step, check }) {
  const width = Number(process.env.W ?? 390)
  const trigger = page.locator("header").getByRole("button", { name: /menu$/ })
  const menu = page.getByRole("dialog", { name: "Menu" })
  const pages = menu.getByRole("navigation", { name: "Pages" })
  const themeSwitch = menu.getByRole("switch", { name: "Dark theme" })
  const focused = (locator) => locator.evaluate((element) => element === document.activeElement)
  const dark = () => page.evaluate(() => document.documentElement.classList.contains("dark"))
  const settle = () => page.waitForTimeout(500)
  /** The theme's view transition wipes across the page. */
  const wiped = () => page.waitForTimeout(1200)
  const open = async () => {
    await trigger.tap()
    await menu.waitFor()
    await settle()
  }

  await page.setViewportSize({ width, height: 844 })

  const start = await step("open a graph", async () => {
    await page.goto("/?x=duration&y=score")
    await page.locator('[data-chart-frame="loaded"]').waitFor({ timeout: 60_000 })
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    const controls = await page.locator("header").getByRole("button").count()
    return { controls, name: await trigger.innerText(), overflow }
  })
  check(start.controls === 1, `one button in the header, got ${start.controls}`)
  check(start.name.includes("Graphs"), `the button names the page, got ${start.name}`)
  check(start.overflow <= 0, `the page scrolls sideways by ${start.overflow}px`)

  const opened = await step("open the menu", async () => {
    await open()
    const rows = await menu.locator("a, button, label").evaluateAll((all) =>
      all.map((row) => {
        const box = row.getBoundingClientRect()
        return { row: row.textContent, width: Math.round(box.width), height: Math.round(box.height) }
      }),
    )
    return { rows, current: await pages.locator('[aria-current="page"]').allInnerTexts() }
  })
  const small = opened.rows.filter((row) => row.width < 44 || row.height < 44)
  check(small.length === 0, `rows too small to tap: ${JSON.stringify(small)}`)
  check(opened.current.join() === "Graphs", `Graphs is the current page, got ${opened.current}`)

  await step("Escape closes it", async () => {
    await page.keyboard.press("Escape")
    await menu.waitFor({ state: "hidden" })
    await settle()
    check(await focused(trigger), "focus returns to the menu button")
  })

  for (const name of ["Examples", "Usage"]) {
    await step(`go to ${name}`, async () => {
      await open()
      await pages.getByRole("link", { name }).tap()
      await page.waitForURL((url) => url.pathname === `/${name.toLowerCase()}`)
      await menu.waitFor({ state: "hidden" })
      check((await trigger.innerText()).includes(name), `the button names ${name}`)
    })
  }

  const back = await step("back to the graph", async () => {
    await open()
    await pages.getByRole("link", { name: "Graphs" }).tap()
    await page.waitForURL((url) => url.pathname === "/")
    await menu.waitFor({ state: "hidden" })
    return new URL(page.url()).searchParams.get("x")
  })
  check(back === "duration", `the last graph comes back, got x=${back}`)

  // Without the tracker, Feedback shows no form to take focus.
  await page.evaluate(() => {
    window.umami = { track: () => Promise.resolve() }
  })
  for (const [row, title] of DIALOGS) {
    const dialog = page.getByRole("dialog", { name: title })
    await step(`${row} replaces the menu`, async () => {
      // iOS doesn't focus a tapped button, so nothing here can count on the row or the menu
      // button having had focus.
      await page.evaluate(() => {
        const drop = (event) => event.target.closest("button")?.blur()
        document.addEventListener("click", drop, { capture: true })
        window.stopDropping = () => document.removeEventListener("click", drop, { capture: true })
      })
      await open()
      await menu.getByRole("button", { name: row }).tap()
      await dialog.waitFor()
      await settle()
      await page.evaluate(() => window.stopDropping())
      const count = await page.getByRole("dialog").count()
      check(count === 1, `${count} dialogs open at once`)
      check(
        await dialog.evaluate((element) => element.contains(document.activeElement)),
        `focus is in ${title}`,
      )
    })
    await step(`close ${row}`, async () => {
      await dialog.getByRole("button", { name: "Close" }).tap()
      await dialog.waitFor({ state: "hidden" })
      await settle()
      check(await focused(trigger), `focus returns to the menu button after ${row}`)
      check((await menu.count()) === 0, "the menu stays closed")
    })
  }

  await step("switch the theme", async () => {
    await open()
    const before = await dark()
    check((await themeSwitch.isChecked()) === before, "the switch shows the theme on screen")
    await themeSwitch.tap()
    await wiped()
    check((await dark()) === !before, "the switch flips the theme")
    check((await themeSwitch.isChecked()) === !before, "the switch follows")
    await page.keyboard.press("d")
    await wiped()
    check((await dark()) === before, "one press of d flips it back once")
    check((await themeSwitch.isChecked()) === before, "the switch follows the key")
    await themeSwitch.tap()
    await wiped()
    return { dark: await dark() }
  })

  const footer = await step("the footer keeps Sources", async () => {
    await page.keyboard.press("Escape")
    await menu.waitFor({ state: "hidden" })
    const about = page.getByRole("navigation", { name: "About" })
    await about.scrollIntoViewIfNeeded()
    return about
      .locator("a, button")
      .evaluateAll((all) =>
        all.filter((link) => link.offsetParent != null).map((link) => link.textContent.trim()),
      )
  })
  check(footer.join() === "Sources", `the footer holds Sources alone, got ${footer}`)
}
