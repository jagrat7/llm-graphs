/**
 * The Usage board's cap: closed, it holds the whole rows that fit the screen with the toggle still
 * on it; open, every row sits above the footer instead of painting over it (the cap once outlived
 * the open state on a phone). With two chips open, the second board fits the screen once scrolled
 * up under the header. The credit lines live in the footer's Sources dialog. Run it plain and with
 * `--phone`. Name the two chips with `CHIPS` (keys, comma-separated). Needs `OPENROUTER_API_KEY`
 * and network.
 */
const CHIPS = (process.env.CHIPS ?? "coding,image").split(",")
export default async function usageShowMore({ page, step, check }) {
  const rows = page.locator("main ol > li")
  const toggle = page.getByRole("button", { name: /^Show (more|less)$/ })

  const geometry = () =>
    page.evaluate(() => {
      const list = document.querySelector("main ol")
      const box = list?.parentElement?.parentElement
      const items = [...(list?.children ?? [])]
      const boxRect = box.getBoundingClientRect()
      const fullyShown = items.filter(
        (item) => item.getBoundingClientRect().bottom <= boxRect.bottom - 8,
      ).length
      const footer = document.querySelector("footer")?.getBoundingClientRect()
      const last = items.at(-1)?.getBoundingClientRect()
      const button = [...document.querySelectorAll("button")].find((node) =>
        /^Show (more|less)$/.test(node.textContent.trim()),
      )
      return {
        innerHeight: window.innerHeight,
        rows: items.length,
        fullyShown,
        boxClipsContent: box.scrollHeight > box.clientHeight + 1,
        toggleBottom: Math.round(button?.getBoundingClientRect().bottom + window.scrollY),
        lastRowBottom: Math.round(last.bottom + window.scrollY),
        footerTop: Math.round(footer.top + window.scrollY),
        creditOnPage: /CC BY 4\.0|Source: OpenRouter/.test(document.querySelector("main").textContent),
      }
    })

  const closed = await step("closed board fits the screen", async () => {
    await page.goto("/usage")
    await rows.first().waitFor({ timeout: 60_000 })
    await toggle.waitFor({ timeout: 30_000 })
    await page.waitForTimeout(1_500)
    return geometry()
  })
  check(closed.toggleBottom <= closed.innerHeight, "the Show more toggle is on the first screen")
  check(closed.fullyShown >= 5, "the closed board shows at least five whole rows")
  check(!closed.creditOnPage, "the credit line is no longer under the board")

  const opened = await step("open board stays above the footer", async () => {
    for (let attempt = 0; attempt < 8; attempt++) {
      await toggle.click()
      if ((await toggle.textContent()).includes("Show less")) break
      await page.waitForTimeout(500)
    }
    await page.waitForTimeout(500)
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await page.waitForTimeout(500)
    return geometry()
  })
  check(!opened.boxClipsContent, "the open box holds every row")
  check(opened.lastRowBottom <= opened.footerTop, "the last row ends above the footer")

  const second = await step("a second board fits the screen once scrolled to", async () => {
    await page.goto(`/usage?category=${encodeURIComponent(JSON.stringify(CHIPS))}`)
    await page.locator("main section").nth(1).locator("ol > li").first().waitFor({ timeout: 60_000 })
    await page.waitForTimeout(1_500)
    return page.evaluate(() => {
      const section = document.querySelectorAll("main section")[1]
      const header = document.querySelector("header").getBoundingClientRect().height
      window.scrollTo(0, section.getBoundingClientRect().top + window.scrollY - header)
      const button = [...section.querySelectorAll("button")].find((node) =>
        /^Show (more|less)$/.test(node.textContent.trim()),
      )
      const rows = section.querySelectorAll("ol > li").length
      return {
        boards: document.querySelectorAll("main section").length,
        rows,
        innerHeight: window.innerHeight,
        toggleBottom: button ? Math.round(button.getBoundingClientRect().bottom) : null,
      }
    })
  })
  check(second.boards >= 2, "two boards are open")
  check(
    second.toggleBottom == null || second.toggleBottom <= second.innerHeight,
    "the second board's toggle is on screen once the board is scrolled up",
  )

  const dialog = await step("the Sources dialog credits the usage sources", async () => {
    await page.getByRole("button", { name: "Sources" }).click()
    const section = page.getByRole("region", { name: "Usage" })
    await section.waitFor({ timeout: 30_000 })
    await section.scrollIntoViewIfNeeded()
    return { text: await section.textContent() }
  })
  check(/OpenRouter/.test(dialog.text), "the dialog names OpenRouter")
  check(/Source: OpenRouter \(openrouter\.ai\/rankings\), as of/.test(dialog.text), "with its credit line")
}
