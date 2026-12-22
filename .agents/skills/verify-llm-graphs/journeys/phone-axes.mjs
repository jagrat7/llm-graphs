/**
 * The Graphs page's controls on a phone: the plot near the top with its views and an Axes button
 * over it, the Axes sheet that holds the pickers, swaps and log and Pareto switches, and the model
 * key under the plot, whose entries hold a highlight. Checks the order on the page, that each
 * change in the sheet reaches the link and the chart while it stays open with the plot in view,
 * that its menus take a tap and stay on screen, and that a tap on the key moves or drops the
 * highlight and never removes a model. Run it with `--phone`, and with `W` for another width.
 */
export default async function phoneAxes({ page, step, check }) {
  const width = Number(process.env.W ?? 390)
  const loaded = () => page.locator('[data-chart-frame="loaded"]').waitFor({ timeout: 60_000 })
  const settle = () => page.waitForTimeout(700)
  const param = (name) => new URL(page.url()).searchParams.get(name)
  const sheet = page.getByRole("dialog", { name: "Axes" })
  const trigger = page.getByRole("button", { name: "Axes", exact: true })
  const views = page.getByRole("group", { name: "Chart view" })
  const highlights = page.getByRole("button", { name: /^Highlight / })
  const frontier = sheet.getByRole("button", { name: "Pareto frontier" })
  const held = () =>
    highlights.evaluateAll((all) =>
      all.flatMap((entry, index) => (entry.ariaPressed === "true" ? [index] : [])),
    )
  /** The marks the chart fades while another model is lit. */
  const faded = () =>
    page
      .locator(".ts-chart__marks *")
      .evaluateAll((marks) => marks.filter((mark) => Number(getComputedStyle(mark).opacity) < 0.5).length)
  const top = async (locator) => Math.round((await locator.boundingBox()).y)
  const overflow = () =>
    page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  /** Opens one of the sheet's menus, checks it fits the screen, and taps a choice. */
  const choose = async (field, option) => {
    await sheet.getByRole("combobox", { name: field }).tap()
    const list = page.locator('[data-slot="select-content"][data-open]')
    await list.waitFor()
    await settle()
    const box = await list.boundingBox()
    check(
      box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= 844,
      `${field}'s menu stays on screen: ${JSON.stringify(box)}`,
    )
    await list.getByRole("option", { name: option }).tap()
    await list.waitFor({ state: "hidden" })
    await settle()
  }

  await page.setViewportSize({ width, height: 844 })

  const order = await step("open a scatter", async () => {
    await page.goto("/?x=cost&y=score&view=scatter")
    await loaded()
    await settle()
    return {
      views: await top(views),
      axes: await top(trigger),
      plot: await top(page.locator('[data-slot="chart-plot"]')),
      key: await top(page.getByRole("list", { name: "Selected models" })),
      search: await top(page.getByRole("combobox", { name: "Models" })),
      share: await top(page.getByRole("button", { name: "Share" })),
      words: await views.innerText(),
      pickers: await page.getByRole("combobox", { name: "X-axis metric" }).count(),
      overflow: await overflow(),
    }
  })
  check(order.views === order.axes, "the views and Axes share a row")
  check(order.plot <= 170, `the plot starts near the top, got ${order.plot}px`)
  check(
    order.axes < order.plot && order.plot < order.key && order.key < order.search && order.search < order.share,
    `toolbar, plot, key, search, then Share: ${JSON.stringify(order)}`,
  )
  check(/Scatter\s+Bars\s+Quadrant/.test(order.words), `the views are words, got ${order.words}`)
  check(order.pickers === 0, "the axis pickers aren't on the page")
  check(order.overflow <= 0, `the page scrolls sideways by ${order.overflow}px`)

  const opened = await step("open the Axes sheet", async () => {
    await trigger.tap()
    await sheet.waitFor()
    await settle()
    const small = await sheet.locator("button").evaluateAll((all) =>
      all.flatMap((button) => {
        const box = button.getBoundingClientRect()
        return box.width < 44 || box.height < 44
          ? [`${button.ariaLabel ?? button.textContent} ${box.width}x${box.height}`]
          : []
      }),
    )
    const overlay = await page
      .locator('[data-slot="sheet-overlay"]')
      .evaluate((each) => [getComputedStyle(each).backgroundColor, getComputedStyle(each).backdropFilter])
    return { small, overlay, sheet: await top(sheet), plot: await top(page.locator('[data-slot="chart-plot"]')) }
  })
  check(opened.small.length === 0, `controls too small to tap: ${opened.small.join(", ")}`)
  check(opened.sheet - opened.plot >= 200, `the plot shows above the sheet, by ${opened.sheet - opened.plot}px`)
  check(
    /, 0\)$|\/ 0\)$/.test(opened.overlay[0]) && opened.overlay[1] === "none",
    `nothing dims the plot behind the sheet, got ${opened.overlay}`,
  )

  const log = sheet.getByRole("button", { name: "Log scale for Task cost" })
  await step("switch log and Pareto", async () => {
    const was = await log.getAttribute("aria-pressed")
    await log.tap()
    await settle()
    check((await log.getAttribute("aria-pressed")) !== was, "the log switch flips")
    check((param("log") ?? param("linear") ?? "").includes("cost"), "the log choice is in the link")
    await frontier.tap()
    await settle()
    check((await frontier.getAttribute("aria-pressed")) === "true", "the Pareto switch turns on")
    await frontier.tap()
    await settle()
  })

  await step("swap X and Y", async () => {
    await sheet.getByRole("button", { name: "Swap the X and Y axes" }).tap()
    await settle()
    check(param("x") === "score" && param("y") === "cost", `the link swaps too, got ${page.url()}`)
    await sheet.getByRole("button", { name: "Swap the X and Y axes" }).tap()
    await settle()
  })

  await step("change X", async () => {
    await choose("X-axis metric", /^Duration/)
    check(param("x") === "duration", `X is in the link, got ${page.url()}`)
    check(await sheet.isVisible(), "the sheet stays open")
  })

  await step("change the Y benchmark", async () => {
    const before = await sheet.getByRole("combobox", { name: "Y-axis data source" }).innerText()
    await choose("Y-axis data source", /^CursorBench/)
    const after = await sheet.getByRole("combobox", { name: "Y-axis data source" }).innerText()
    check(before !== after && after.includes("CursorBench"), `the benchmark changes, got ${after}`)
    check(await sheet.isVisible(), "the sheet stays open")
  })

  await step("add Z", async () => {
    await choose("Add Z axis", /^Context/)
    await page.waitForTimeout(1500)
    check(param("z") === "context", `Z is in the link, got ${page.url()}`)
    check(await sheet.getByRole("button", { name: "Swap the Y and Z axes" }).isVisible(), "Y and Z can swap")
  })

  const cube = await step("the cube's views take the views' place", async () => {
    await sheet.getByRole("button", { name: "Close" }).tap()
    await sheet.waitFor({ state: "hidden" })
    await settle()
    return {
      perspective: await top(page.getByRole("button", { name: "Perspective" })),
      axes: await top(trigger),
      highlights: await highlights.count(),
      overflow: await overflow(),
    }
  })
  check(cube.perspective === cube.axes, "Perspective shares Axes' row")
  check(cube.highlights === 0, "the key offers no highlight the cube can't show")
  check(cube.overflow <= 0, `the page scrolls sideways by ${cube.overflow}px`)

  await step("remove Z", async () => {
    await trigger.tap()
    await sheet.getByRole("button", { name: "Remove Z axis and return to the 2D chart" }).tap()
    await page.waitForFunction(() => !new URLSearchParams(location.search).has("z"), null, { timeout: 10_000 })
    check(await sheet.isVisible(), "the sheet stays open")
    await page.keyboard.press("Escape")
    await sheet.waitFor({ state: "hidden" })
  })

  const picks = await step("tap a key entry", async () => {
    await page.goto("/?x=cost&y=score&view=scatter")
    await loaded()
    await page.waitForTimeout(1500)
    const count = await highlights.count()
    const before = await faded()
    await highlights.nth(0).tap()
    await settle()
    return { count, before, faded: await faded(), held: await held() }
  })
  check(picks.held.join() === "0", `the tapped entry is held, got ${picks.held}`)
  check(picks.faded > picks.before, "the other models fade")

  const moved = await step("tap another", async () => {
    await highlights.nth(1).tap()
    await settle()
    return { held: await held(), faded: await faded() }
  })
  check(moved.held.join() === "1", `the highlight moves, got ${moved.held}`)

  const dropped = await step("tap it again", async () => {
    await highlights.nth(1).tap()
    await settle()
    return { held: await held(), faded: await faded(), count: await highlights.count() }
  })
  check(dropped.held.length === 0, "a second tap drops the highlight")
  check(dropped.faded === picks.before, "and the chart lights every model again")
  check(dropped.count === picks.count, "no tap removes a model")
  check(
    (await page.getByRole("list", { name: "Selected models" }).getByRole("button", { name: /^Remove / }).count()) === 0,
    "a phone's key has no remove buttons",
  )

  const chips = await step("tap through the chips quickly", async () => {
    const row = page.getByRole("navigation", { name: "Graphs by category" })
    for (const key of ["video", "image", "coding", "video"]) {
      await row.locator(`[data-category="${key}"]`).tap()
      await page.waitForTimeout(200)
    }
    await settle()
    return page.locator('[role="status"]').filter({ hasText: "Shift" }).count()
  })
  check(chips === 0, "a touch reader never sees the Shift hint")
}
