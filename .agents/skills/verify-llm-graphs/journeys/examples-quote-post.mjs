// A quote post on the Examples page shows the post it quotes inside it, on the card and in the
// open preview. Needs the quote post submitted to the run's own MCP first (see
// features/examples.md). POST names its link (default: a Gemini Live demo quoted by a post of
// event photos) and QUOTED the quoted author's handle. EXPECT=none checks the build before the
// quote was shown: no quoted author anywhere.

const postUrl = process.env.POST ?? "https://x.com/DynamicWebPaige/status/2001830523711426644"
const quoted = process.env.QUOTED ?? "geeky_dan"
const shown = process.env.EXPECT !== "none"

export default async function ({ page, step, check }) {
  await page.goto("/examples", { waitUntil: "networkidle" })
  const card = page.locator("figure").filter({ has: page.locator(`a[href="${postUrl}"]`) })
  check((await card.count()) === 1, `the page shows ${postUrl} (submit it first if not)`)

  await step("card", async () => {
    await card.scrollIntoViewIfNeeded()
    const text = await card.innerText()
    const hasQuote = text.includes(`@${quoted}`)
    check(hasQuote === shown, `card ${shown ? "shows" : "lacks"} the quoted author (text: ${text})`)
    return { text }
  })

  await step("preview", async () => {
    await card.locator("button").first().click()
    const dialog = page.getByRole("dialog")
    await dialog.waitFor()
    await page.waitForTimeout(800)
    const text = await dialog.innerText()
    const hasQuote = text.includes(`@${quoted}`)
    check(hasQuote === shown, `preview ${shown ? "shows" : "lacks"} the quoted author`)
    const videos = await dialog.locator("video").count()
    if (shown) check(videos > 0, `preview plays the quoted video (videos: ${videos})`)
    return { videos, text }
  })

  if (shown) {
    await step("preview-quote", async () => {
      const quote = page.getByRole("dialog").locator("video").first()
      await quote.scrollIntoViewIfNeeded()
      return { src: await quote.getAttribute("src") }
    })

    await step("quote-opens-preview", async () => {
      await page.keyboard.press("Escape")
      await page.getByRole("dialog").waitFor({ state: "hidden" })
      const quote = card.locator("figcaption button")
      check((await quote.count()) === 1, "the card's quote is a button")
      await quote.click()
      const dialog = page.getByRole("dialog")
      await dialog.waitFor()
      check((await dialog.locator("video").count()) > 0, "the quote opens the preview with its video")
      return { cursor: await quote.evaluate((el) => getComputedStyle(el).cursor) }
    })
  }
}
