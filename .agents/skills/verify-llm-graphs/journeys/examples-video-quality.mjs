// A Bluesky video plays its sharpest stream in the preview from the first seconds, rather than
// the 360p stream hls.js would start on. Needs Bluesky video posts on the page: run `up` with
// X_POSTS_FIXTURE=dev/bombadil/x-posts.json. VIDEO names the post's link; MIN_HEIGHT the shortest
// side the playing frames must reach (720 for Bluesky's top stream). BEFORE=1 only records what
// plays, for a revision without the fix.

const videoPost = process.env.VIDEO ?? "https://bsky.app/profile/theo.io/post/3n3kgrlewxc2a"
const minSide = Number(process.env.MIN_HEIGHT ?? 720)
const before = process.env.BEFORE === "1"
const postLink = (url) => `a[href^="https://bsky.app/profile/"][href$="/post/${url.split("/").at(-1)}"]`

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
  const card = page
    .locator("figure")
    .filter({ has: page.locator(`figcaption ${postLink(videoPost)}`) })
  check((await card.count()) === 1, `the page shows ${videoPost}`)
  await card.scrollIntoViewIfNeeded()

  await step("video-playing", async () => {
    const dialog = await openPreview(page, card)
    const video = dialog.locator("video").first()
    await page.waitForFunction(
      () => (document.querySelector('[role="dialog"] video')?.readyState ?? 0) >= 2,
      null,
      { timeout: 20_000 },
    )
    await video.evaluate((video) => {
      video.muted = true
      return video.play()
    })
    await page.waitForFunction(
      () => (document.querySelector('[role="dialog"] video')?.currentTime ?? 0) > 3,
      null,
      { timeout: 30_000 },
    )
    await video.evaluate((video) => video.pause())
    const state = await video.evaluate((video) => ({
      currentTime: Number(video.currentTime.toFixed(2)),
      videoWidth: video.videoWidth,
      videoHeight: video.videoHeight,
    }))
    const shortest = Math.min(state.videoWidth, state.videoHeight)
    if (!before) check(shortest >= minSide, `frames play at ${minSide}p or sharper (${shortest}p)`)
    return { ...state, shortestSide: shortest }
  })
}
