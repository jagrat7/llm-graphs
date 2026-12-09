// The open preview centres its media in the media column on wide screens, so a wide video
// sits in the middle instead of at the top, and media taller than the column still starts at
// the top and scrolls. Needs posts on the page: run `up` with
// X_POSTS_FIXTURE=$PWD/dev/bombadil/x-posts.json. POST names the post (default: one landscape
// video; a post with many photos checks the overflow). BEFORE=1 strips the centring class to
// show the old layout.

const postUrl = process.env.POST ?? "https://x.com/Chengzilhy/status/2128319506699399396"
const before = process.env.BEFORE === "1"

export default async function ({ page, step, check }) {
  await page.goto("/examples", { waitUntil: "networkidle" })
  const card = page.locator("figure").filter({ has: page.locator(`a[href="${postUrl}"]`) })
  check((await card.count()) === 1, `the page shows ${postUrl}`)

  await step(before ? "preview-before" : "preview", async () => {
    await card.scrollIntoViewIfNeeded()
    await card.locator("button").first().click()
    const dialog = page.getByRole("dialog")
    await dialog.waitFor()
    const media = dialog.locator("video, img:not([class*=rounded-full])").first()
    await media.waitFor()
    const column = media.locator("xpath=..")
    if (before) await column.evaluate((el) => el.classList.remove("lg:justify-center-safe"))
    await media.evaluate((el) => el.pause?.())
    await page.waitForTimeout(800)
    const c = await column.boundingBox()
    const first = await media.boundingBox()
    const last = await column.locator(":scope > *").last().boundingBox()
    const overflows = await column.evaluate((el) => el.scrollHeight > el.clientHeight + 1)
    const top = first.y - c.y
    const bottom = c.y + c.height - (last.y + last.height)
    if (!before) {
      if (overflows) check(Math.abs(top) <= 1, `overflowing media starts at the top (top ${top})`)
      else check(Math.abs(top - bottom) <= 2, `media is centred (top ${top}, bottom ${bottom})`)
    }
    return { overflows, top, bottom }
  })
}
