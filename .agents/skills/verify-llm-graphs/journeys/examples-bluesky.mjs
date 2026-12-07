// Bluesky posts on the Examples page: each card credits Bluesky and links to the post, a video
// streams its HLS playlist in the preview, and a photo opens at full size. Needs Bluesky posts on
// the page: run `up` with X_POSTS_FIXTURE=dev/bombadil/x-posts.json, or submit them to the run's
// MCP. VIDEO and PHOTOS name a video post's link and a photo post's link. Cards link by the
// author's DID, so a post is found by its record key, the link's last part.

const videoPost = process.env.VIDEO ?? "https://bsky.app/profile/theo.io/post/3n3kgrlewxc2a"
const photoPost =
  process.env.PHOTOS ?? "https://bsky.app/profile/rosemarie001.bsky.social/post/3n362rp4pbs2x"
const postLink = (url) => `a[href^="https://bsky.app/profile/"][href$="/post/${url.split("/").at(-1)}"]`

/** Clicks a card's plate until its preview opens, since a click before hydration does nothing. */
async function openPreview(page, card) {
  const dialog = page.getByRole("dialog")
  for (let attempt = 0; attempt < 20 && !(await dialog.isVisible()); attempt++) {
    await card.locator("button").first().click()
    await dialog.waitFor({ timeout: 1_000 }).catch(() => {})
  }
  await dialog.waitFor()
  return dialog
}

export default async function ({ page, step, check }) {
  await page.goto("/examples", { waitUntil: "load", timeout: 90_000 })
  await page.locator("figure").first().waitFor()
  const cardOf = (url) =>
    page.locator("figure").filter({ has: page.locator(`figcaption ${postLink(url)}`) })

  await step("cards", async () => {
    const card = cardOf(videoPost)
    check((await card.count()) === 1, `the page shows ${videoPost}`)
    await card.scrollIntoViewIfNeeded()
    const credit = card.locator(`figcaption ${postLink(videoPost)}`)
    const label = await credit.getAttribute("aria-label")
    check(label?.includes("on Bluesky"), `the credit names Bluesky (${label})`)
    const plate = card.locator("img").first()
    await plate.evaluate((img) => img.decode())
    const width = await plate.evaluate((img) => img.naturalWidth)
    check(width > 0, "the video's thumbnail loads on the plate")
    const bluesky = await page.locator('figcaption a[href^="https://bsky.app/"]').count()
    return { label, plateWidth: width, blueskyCards: bluesky, title: await page.title() }
  })

  await step("video-preview", async () => {
    const dialog = await openPreview(page, cardOf(videoPost))
    const video = dialog.locator("video").first()
    await page.waitForFunction(
      () => {
        const video = document.querySelector('[role="dialog"] video')
        return video != null && video.readyState >= 2
      },
      null,
      { timeout: 20_000 },
    )
    await video.evaluate((video) => {
      video.muted = true
      return video.play()
    })
    await page.waitForFunction(
      () => (document.querySelector('[role="dialog"] video')?.currentTime ?? 0) > 1,
      null,
      { timeout: 20_000 },
    )
    const state = await video.evaluate((video) => ({
      src: video.currentSrc,
      readyState: video.readyState,
      currentTime: video.currentTime,
      videoWidth: video.videoWidth,
    }))
    check(state.videoWidth > 0, "the video decodes frames")
    const open = dialog.getByRole("link", { name: /Open post/ })
    const href = await open.getAttribute("href")
    check(href?.endsWith(videoPost.split("/").at(-1)), `Open post links to the post (${href})`)
    return state
  })

  await step("photo-preview", async () => {
    await page.keyboard.press("Escape")
    await page.getByRole("dialog").waitFor({ state: "hidden" })
    const card = cardOf(photoPost)
    await card.scrollIntoViewIfNeeded()
    const dialog = await openPreview(page, card)
    const images = dialog.locator("img[src*='feed_fullsize']")
    check((await images.count()) >= 1, "the preview shows the full-size images")
    await images.first().evaluate((img) => img.decode())
    return {
      images: await images.count(),
      naturalWidth: await images.first().evaluate((img) => img.naturalWidth),
    }
  })
}
