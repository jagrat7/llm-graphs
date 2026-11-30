// Hovering a post on the Examples page shows the pointing hand. Needs posts: send a model's
// post links to the run's own MCP first (see features/examples.md). Headless screenshots don't
// draw the OS cursor, so each hover step pins a label with the computed cursor at the pointer.
// Set EXPECT=<cursor> to check a value other than pointer (e.g. EXPECT=zoom-in before a fix).

const expected = process.env.EXPECT ?? "pointer"

const cursorAt = (page, x, y) =>
  page.evaluate(
    ([x, y]) => {
      const el = document.elementFromPoint(x, y)
      const label = document.createElement("div")
      const cursor = getComputedStyle(el).cursor
      label.textContent = `cursor: ${cursor}`
      label.dataset.cursorLabel = ""
      Object.assign(label.style, {
        position: "fixed",
        left: `${x + 14}px`,
        top: `${y + 14}px`,
        zIndex: 99999,
        padding: "2px 6px",
        font: "12px ui-monospace, monospace",
        background: "#111",
        color: "#fff",
        borderRadius: "4px",
        pointerEvents: "none",
      })
      document.querySelectorAll("[data-cursor-label]").forEach((old) => old.remove())
      document.body.append(label)
      return { cursor, tag: el.tagName.toLowerCase() }
    },
    [x, y],
  )

async function hover(page, locator) {
  await locator.scrollIntoViewIfNeeded()
  const box = await locator.boundingBox()
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.waitForTimeout(250)
  return cursorAt(page, x, y)
}

export default async function ({ page, step, check }) {
  await page.goto("/examples", { waitUntil: "networkidle" })
  const card = page.locator("figure").first()
  check((await card.count()) > 0, "the page shows a post (submit posts first if not)")

  await step("hover-post-cover", async () => {
    const result = await hover(page, card.locator("button").first())
    check(result.cursor === expected, `post cover shows ${expected} (got ${result.cursor} on ${result.tag})`)
    return result
  })

  await step("hover-post-badge", async () => {
    const badges = card.locator("button span.absolute > span")
    if ((await badges.count()) === 0) return { skipped: "first post has no badge" }
    const result = await hover(page, badges.first())
    check(result.cursor === expected, `badge shows ${expected} (got ${result.cursor} on ${result.tag})`)
    return result
  })

  await step("hover-post-credit-link", async () => {
    const result = await hover(page, card.locator("figcaption a"))
    check(result.cursor === "pointer", `credit link shows pointer (got ${result.cursor})`)
    return result
  })

  await step("dialog-open-post-link", async () => {
    await page.evaluate(() => document.querySelectorAll("[data-cursor-label]").forEach((el) => el.remove()))
    await card.locator("button").first().click()
    const link = page.getByRole("dialog").getByRole("link", { name: /Open post/ })
    await link.waitFor()
    const result = await hover(page, link)
    check(result.cursor === "pointer", `Open post shows pointer (got ${result.cursor})`)
    return result
  })
}
