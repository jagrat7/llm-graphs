/**
 * A ratings-only arena, such as Artificial Analysis's video arena, as a reader meets it: chosen
 * from the Y-axis source menu on its category's chart, drawn against the cost its sibling board
 * measures (named under the X axis), never an empty chart. The category chip stays filled, and
 * choosing it again goes back to the category's default board. Name the arena with SOURCE and
 * LABEL, its category chip with CHIP and that chip's default board with BOARD:
 * `SOURCE=artificialAnalysisVideo LABEL='Artificial Analysis Video Arena' CHIP=Video
 * BOARD=designArenaVideo BOARD_LABEL='DesignArena Video' llmg browse rating-arena.mjs`.
 * X is the chip's X axis, `duration` for a board that measures time but not cost.
 */
const SOURCE = process.env.SOURCE ?? "artificialAnalysisVideo"
const LABEL = process.env.LABEL ?? "Artificial Analysis Video Arena"
const CHIP = process.env.CHIP ?? "Video"
const BOARD = process.env.BOARD ?? "designArenaVideo"
const BOARD_LABEL = process.env.BOARD_LABEL ?? "DesignArena Video"
const X = process.env.X ?? "cost"

export default async function ratingArena({ page, step, check }) {
  const frame = page.locator('[data-chart-frame="loaded"]')
  const loaded = () => frame.waitFor({ timeout: 60_000 })
  const marks = frame.locator(
    '[data-slot="chart-plot"] .ts-chart__marks :is(circle, rect[class*="chart-logo"])',
  )
  const graphs = page.getByRole("navigation", { name: "Graphs by category" })
  const chip = graphs.getByRole("link", { name: CHIP, exact: true })
  const settled = async () => {
    await marks.first().waitFor()
    let last = -1
    for (let count = await marks.count(); count !== last; count = await marks.count()) {
      last = count
      await page.waitForTimeout(750)
    }
    return last
  }
  const xVia = () =>
    page.evaluate(() => {
      const text = document.body.innerText
      return text.match(/via\s+([^\n]+)/)?.[1] ?? null
    })

  const menu = await step("y-axis source menu on the category chart", async () => {
    await page.goto("/?x=cost&y=score")
    await loaded()
    await chip.click()
    await page.waitForURL((url) => url.searchParams.get("ySource") === BOARD)
    await loaded()
    await page.getByRole("combobox", { name: "Y-axis data source" }).click()
    await page.getByRole("option", { name: LABEL, exact: true }).waitFor()
    return { options: await page.getByRole("option").allTextContents() }
  })
  check(menu.options.some((name) => name.trim() === LABEL), `${LABEL} is a Y-axis source`)

  const chosen = await step("choose the arena", async () => {
    await page.getByRole("option", { name: LABEL, exact: true }).click()
    await page.waitForURL((url) => url.searchParams.get("ySource") === SOURCE)
    await loaded()
    const count = await settled()
    const url = new URL(page.url())
    return {
      url: url.pathname + url.search,
      x: url.searchParams.get("x"),
      marks: count,
      xVia: await xVia(),
      empty: await page.locator('[data-slot="empty-title"]').count(),
      chipFilled: (await chip.getAttribute("aria-current")) === "page",
    }
  })
  check(chosen.x === X, `X stays on ${X}, got ${chosen.x}`)
  check(chosen.marks >= 2, `the arena draws points against ${X}, got ${chosen.marks}`)
  check(chosen.empty === 0, "no empty state")
  check(chosen.chipFilled, `the ${CHIP} chip stays filled on the arena's chart`)

  const tooltip = await step("hover a point", async () => {
    await marks.first().hover({ force: true })
    const box = page.locator(".ts-chart-tooltip")
    await box.waitFor({ timeout: 10_000 })
    return { text: (await box.innerText()).replaceAll("\n", " ") }
  })
  // The rating carries its interval, and the cost or time names the board it was measured on.
  check(/Y Preference rating [\d,]+ points \([\d,]+–[\d,]+\)/.test(tooltip.text), "the rating shows its interval")
  check(tooltip.text.includes(BOARD_LABEL), `the ${X} credits the board it comes from`)

  await step("phone layout", async () => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.reload()
    await loaded()
    return {
      marks: await settled(),
      overflow: await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    }
  })
  await page.setViewportSize({ width: 1440, height: 900 })

  const back = await step("the chip goes back to its default board", async () => {
    await page.reload()
    await loaded()
    await chip.click()
    await page.waitForURL((url) => url.searchParams.get("ySource") === BOARD)
    return { ySource: new URL(page.url()).searchParams.get("ySource") }
  })
  check(back.ySource === BOARD, `the ${CHIP} chip opens ${BOARD}`)
}
