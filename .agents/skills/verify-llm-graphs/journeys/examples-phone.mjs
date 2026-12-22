// The Examples page on a phone: one card per row with its media, name and author on screen, the
// sort in words beside the filter, and a preview whose close button stays in reach upright and
// sideways. Needs posts with a video among them: a live run has them, or run `up` with
// X_POSTS_FIXTURE=$PWD/dev/bombadil/x-posts.json. Run it with --phone.

const FINGER = 44

export default async function ({ page, step, check }) {
  const open = async (width, height, path = "/examples") => {
    await page.setViewportSize({ width, height })
    await page.goto(path, { waitUntil: "networkidle" })
    await page.locator("figure").first().waitFor()
  }

  for (const width of [320, 390, 430]) {
    await step(`cards-${width}`, async () => {
      await open(width, 844)
      const cards = await page.locator("figure").evaluateAll((all) =>
        all.map((card) => {
          const row = card.parentElement.getBoundingClientRect().width
          const [plate, ...rest] = card.querySelectorAll("button, figcaption > a, figcaption > span > a")
          return {
            alone: Math.abs(card.getBoundingClientRect().width - row) < 1,
            media: plate.querySelector("img")?.getBoundingClientRect().height ?? 0,
            targets: rest.map((target) => target.getBoundingClientRect().height),
          }
        }),
      )
      check(cards.every(({ alone }) => alone), "each card has its row to itself")
      check(cards.every(({ media }) => media <= 844 / 2 + 1), "no media is taller than half the screen")
      check(cards.every(({ targets }) => targets.every((height) => height >= FINGER)), "links and quotes are a finger high")
      return { cards: cards.length }
    })
  }

  await step("sort-by-touch", async () => {
    await open(320, 568)
    const sort = page.getByRole("combobox", { name: "Sort posts" })
    check((await sort.innerText()).trim() === "Newest", "says Newest")
    await sort.tap()
    await page.getByRole("option", { name: "Most liked" }).tap()
    await page.waitForURL(/sort=liked/)
    await page.waitForFunction(() => document.querySelector('[aria-label="Sort posts"]').innerText.trim() === "Most liked")
    const field = await page.locator('[data-slot="input-group"]').first().boundingBox()
    const box = await sort.boundingBox()
    check(Math.abs(field.y - box.y) <= 1 && box.x + box.width <= 320 - 15, "shares the filter's row at 320px")
  })

  for (const [width, height] of [[390, 844], [844, 390]]) {
    await step(`preview-${width}x${height}`, async () => {
      await open(width, height)
      const card = page.locator("figure").filter({ has: page.locator("button img + span svg") }).first()
      await card.locator("button").first().tap()
      const dialog = page.getByRole("dialog")
      const video = dialog.locator("video").first()
      await video.waitFor()
      await page.waitForFunction(() => document.querySelector("[role=dialog] video").currentTime > 0.5, null, { timeout: 30_000 })
      const frame = await video.boundingBox()
      check(frame.y >= 0 && frame.y + frame.height <= height, `the whole video is on screen (${frame.y} to ${frame.y + frame.height})`)
      await dialog.evaluate((el) => el.scrollTo(0, el.scrollHeight))
      const close = dialog.getByRole("button", { name: "Close" })
      const reach = await close.evaluate((el) => {
        const { x, y, width, height } = el.getBoundingClientRect()
        return { onTop: el.contains(document.elementFromPoint(x + width / 2, y + height / 2)), width, height }
      })
      check(reach.onTop && Math.min(reach.width, reach.height) >= FINGER, "Close stays in reach at the end of the post")
      await close.tap()
      await dialog.waitFor({ state: "hidden" })
      return { frame }
    })
  }
}
