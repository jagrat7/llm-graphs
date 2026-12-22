/**
 * The Usage page on a phone, by touch, upright at 390, 360 and 320px and in landscape. Every name shows
 * whole with its version, the switch and the source picker share a row, nothing in the page is
 * wider than the screen, and the closed board and its toggle fit the screen under the header even
 * as names wrap to different heights. A tap opens a row, a tap on its chart leaves the day's
 * reading on show inside the chart, and a second tap on the row closes it. Run it with `--phone`.
 * Needs `OPENROUTER_API_KEY` and network.
 */
const SIZES = [
  [390, 844],
  [360, 740],
  [320, 568],
  [844, 390],
  [640, 360],
]

export default async function usagePhone({ page, step, check }) {
  const rows = page.locator("main ol > li")
  const toggle = page.getByRole("button", { name: /^Show (more|less)$/ })

  for (const [width, height] of SIZES) {
    const size = `${width}x${height}`
    const board = await step(`the board at ${size}`, async () => {
      await page.setViewportSize({ width, height })
      await page.goto("/usage?via=openRouter")
      await rows.first().waitFor({ timeout: 60_000 })
      await toggle.waitFor({ timeout: 30_000 })
      // The dev server's own button floats over the corner a tap may land on.
      await page.addStyleTag({ content: '[data-testid="tanstack_devtools"] { display: none }' })
      await page.waitForLoadState("networkidle").catch(() => {})
      await page.waitForTimeout(1_000)
      return page.evaluate((width) => {
        const rect = (node) => node.getBoundingClientRect()
        const section = document.querySelector("main section")
        const list = section.querySelector("ol")
        const box = rect(list.parentElement.parentElement)
        const button = [...section.querySelectorAll("button")].at(-1)
        const measure = rect(document.querySelector('[aria-label="Measure"]'))
        const via = document.querySelector('[aria-label="Usage source"]')
        const cut = (node) => node.scrollWidth > node.clientWidth + 1
        const names = [...list.querySelectorAll(":scope > li > button > span:nth-child(3)")]
        return {
          header: rect(document.querySelector("header")).height,
          boardHeight: rect(button).bottom - rect(section).top,
          fit: Math.floor(Number.parseFloat(section.style.getPropertyValue("--fit"))),
          uncut: [...list.children].filter((row) => rect(row).bottom <= box.bottom).length,
          rowHeights: [...new Set([...list.children].map((row) => Math.round(rect(row).height)))],
          cutNames: names
            .filter((name) => [name, ...name.children].some(cut))
            .map((name) => name.textContent),
          sameRow: rect(via).top < measure.bottom && rect(via).bottom > measure.top,
          sourceCut: [...via.querySelectorAll("span")].some(cut),
          // The names' own clipped tracks aside, whatever a reader sees ends inside the screen.
          wide: [...section.querySelectorAll("li > button > *")].filter(
            (node) => rect(node).right > width || rect(node).left < 0,
          ).length,
        }
      }, width)
    })
    check(board.cutNames.length === 0, `names show whole at ${size}: ${board.cutNames}`)
    check(board.sameRow, `the switch and the source share a row at ${size}`)
    check(!board.sourceCut, `the source's name shows whole at ${size}`)
    check(board.wide === 0, `rows stay inside the screen at ${size}`)
    check(board.uncut >= board.fit, `every row the cap counts shows uncut at ${size}`)
    check(
      board.header + board.boardHeight <= height,
      `the board and its toggle fit under the header at ${size}: ${board.header + board.boardHeight}`,
    )

    const row = rows.nth(board.fit - 1)
    const button = row.locator("button").first()
    const chart = row.locator('svg[role="img"]')
    const opened = await step(`the last whole row opens by touch at ${size}`, async () => {
      await button.tap()
      await chart.waitFor()
      const { width: chartWidth } = await chart.boundingBox()
      await chart.tap({ position: { x: chartWidth - 12, y: 60 } })
      await page.waitForTimeout(400)
      return chart.evaluate((svg, viewport) => {
        const box = document.querySelector("main ol").parentElement.parentElement
        const texts = [...svg.querySelectorAll("text")].map((text) => text.getBoundingClientRect())
        return {
          reading: svg.querySelector("text:last-child")?.textContent,
          textOutside: texts.filter((text) => text.left < 0 || text.right > viewport).length,
          overlaps: texts.some((a, index) =>
            texts.some(
              (b, other) =>
                other > index &&
                a.left < b.right &&
                b.left < a.right &&
                a.top + 3 < b.bottom &&
                b.top + 3 < a.bottom,
            ),
          ),
          panelBottom: svg.getBoundingClientRect().bottom,
          boxBottom: box.getBoundingClientRect().bottom,
        }
      }, width)
    })
    check(/·/.test(opened.reading ?? ""), `a tap leaves the day's reading at ${size}`)
    check(opened.textOutside === 0, `the chart's text is inside the screen at ${size}`)
    check(!opened.overlaps, `the chart's labels don't overlap at ${size}`)
    check(opened.panelBottom <= opened.boxBottom, `the open row isn't cut at ${size}`)

    const closed = await step(`a second tap closes it at ${size}`, async () => {
      await button.tap()
      await page.waitForTimeout(300)
      return { expanded: await button.getAttribute("aria-expanded") }
    })
    check(closed.expanded === "false", `the row closes at ${size}`)
  }
}
