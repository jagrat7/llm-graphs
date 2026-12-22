// A long X post opens with its whole text, which scrolls inside the preview. POST names its link
// and ENDS the last words of its text. EXPECT=cut checks the build before FxTwitter, which kept
// only the first 280 characters.

const postUrl = process.env.POST ?? "https://x.com/dr_cintas/status/2107939634705559974"
const ends = process.env.ENDS
const cut = process.env.EXPECT === "cut"

export default async function ({ page, step, check }) {
  await page.goto("/examples", { waitUntil: "networkidle" })
  const card = page.locator("figure").filter({ has: page.locator(`a[href="${postUrl}"]`) })
  const showAll = page.getByRole("button", { name: /^Show \d+ more|^Show more|^Show all/ })
  while ((await card.count()) === 0 && (await showAll.count()) > 0) await showAll.first().click()
  check((await card.count()) > 0, `the page shows ${postUrl}`)

  await step("card", async () => {
    await card.first().scrollIntoViewIfNeeded()
    const { height } = await card.first().boundingBox()
    check(height < 600, `the card keeps its size (height: ${height})`)
    return { height }
  })

  await step("preview", async () => {
    await card.first().locator("button").first().click()
    const dialog = page.getByRole("dialog")
    await dialog.waitFor()
    await page.waitForTimeout(800)
    const text = await dialog.locator("[data-slot=dialog-description]").innerText()
    if (ends) check(text.trimEnd().endsWith(ends) === !cut, `the text ${cut ? "is cut" : "is whole"}`)
    return { characters: text.length, end: text.slice(-80) }
  })

  await step("scrolled-to-end", async () => {
    const link = page.getByRole("dialog").getByRole("link", { name: "Open post" })
    await link.scrollIntoViewIfNeeded()
    check(await link.isVisible(), "the preview scrolls to the link after the text")
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    check(overflow <= 0, `nothing scrolls sideways (overflow: ${overflow})`)
  })
}
