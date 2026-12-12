/**
 * The category chip row as a reader meets it: on a phone it keeps one line and scrolls
 * sideways inside itself while the page doesn't; a chip opens its subject's chart, and the
 * chosen chip stays filled and in view after a reload. The Examples page reuses the row as its
 * filter. Name the chip with CHIP (its label) and the benchmark it should open with SOURCE:
 * `CHIP=Video SOURCE=designArenaVideo llmg browse category-row.mjs`. Each step returns the
 * row's box, so a screenshot can be cropped to it.
 */
const CHIP = process.env.CHIP ?? "Image"
const SOURCE = process.env.SOURCE ?? "designArena"

export default async function categoryRow({ page, step, check }) {
  const frame = page.locator('[data-chart-frame="loaded"]')
  const loaded = () => frame.waitFor({ timeout: 60_000 })
  const graphs = page.getByRole("navigation", { name: "Graphs by category" })

  // One line: every chip starts at the same height. Scrolls: it is wider than it shows.
  const measure = (nav) =>
    nav.evaluate((element) => {
      const chips = [...element.children]
      const tops = new Set(chips.map((chip) => Math.round(chip.getBoundingClientRect().top)))
      const box = element.getBoundingClientRect()
      const current = element.querySelector("[aria-current=page]")
      const shown = current?.getBoundingClientRect()
      return {
        chips: chips.map((chip) => chip.textContent.trim()),
        lines: tops.size,
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        scrollLeft: element.scrollLeft,
        current: current?.textContent.trim() ?? null,
        currentInView: shown ? shown.left >= box.left - 1 && shown.right <= box.right + 1 : null,
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        box: { x: box.x, y: box.y, width: box.width, height: box.height },
      }
    })

  await page.setViewportSize({ width: 390, height: 844 })

  const phone = await step("phone row before choosing", async () => {
    await page.goto("/?x=cost&y=score")
    await loaded()
    return measure(graphs)
  })
  check(phone.chips.some((chip) => chip.startsWith(CHIP)), `the row has a ${CHIP} chip`)
  check(phone.lines === 1, `the row keeps one line on a phone, got ${phone.lines}`)
  check(phone.scrollWidth > phone.clientWidth, "the row overflows and scrolls on a phone")
  check(phone.pageOverflow <= 0, `the page itself doesn't scroll sideways, got ${phone.pageOverflow}px`)

  const chosen = await step(`phone choose ${CHIP}`, async () => {
    await graphs.getByRole("link", { name: CHIP, exact: true }).click()
    await page.waitForURL((url) => url.searchParams.get("ySource") === SOURCE)
    await loaded()
    await page.waitForTimeout(1500)
    return { url: page.url(), ...(await measure(graphs)) }
  })
  check(chosen.current === CHIP, `the ${CHIP} chip is filled, got ${chosen.current}`)
  check(chosen.currentInView, `the ${CHIP} chip is in view`)

  const reloaded = await step(`phone reload ${CHIP}`, async () => {
    await page.reload()
    await loaded()
    await page.waitForTimeout(1500)
    return measure(graphs)
  })
  check(reloaded.current === CHIP, `the ${CHIP} chip stays filled after a reload`)
  check(reloaded.currentInView, `the ${CHIP} chip is scrolled into view after a reload`)

  // Example posts live in Redis, which an isolated run leaves blank, so its row may hold no chips.
  const examples = await step("phone examples row", async () => {
    await page.goto("/examples")
    const nav = page.getByRole("navigation", { name: "Examples by category" })
    await nav.waitFor({ state: "attached", timeout: 60_000 })
    await page.waitForTimeout(1000)
    return measure(nav)
  })
  check(examples.lines <= 1, `the Examples row keeps one line, got ${examples.lines}`)
  check(examples.pageOverflow <= 0, "the Examples page doesn't scroll sideways")

  await page.setViewportSize({ width: 1440, height: 900 })

  const desktop = await step(`desktop ${CHIP} chart`, async () => {
    await page.goto("/?x=cost&y=score")
    await loaded()
    await graphs.getByRole("link", { name: CHIP, exact: true }).click()
    await page.waitForURL((url) => url.searchParams.get("ySource") === SOURCE)
    await loaded()
    await page.waitForTimeout(2000)
    return measure(graphs)
  })
  check(desktop.current === CHIP, `the ${CHIP} chip is filled on desktop`)
  check(desktop.lines === 1, "the row is one line on desktop")
}
