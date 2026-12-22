/**
 * The Examples page's HTML holds only the posts it draws, and the browser fetches the rest after.
 * Filters still work before they arrive, and when they never do. Needs example posts: start the
 * run with `X_POSTS_FIXTURE=$PWD/dev/bombadil/x-posts.json`. Name the chip with CATEGORY.
 */
const CATEGORY = process.env.CATEGORY ?? "coding"
const POSTS = "**/api/x-posts/posts"

export default async function examplesFirstPosts({ page, step, check }) {
  const cards = page.locator("section[aria-labelledby^=examples-] figure")
  const chip = page.locator(`nav[aria-label="Examples by category"] [data-category="${CATEGORY}"]`)
  const model = page.locator(`section#${CATEGORY} ul [data-model]`).first()
  const shown = async () => ({
    sections: await page.locator("section[aria-labelledby^=examples-]").evaluateAll((all) => all.map((each) => each.id)),
    cards: await cards.count(),
  })
  const drawn = async (path) =>
    ((await (await page.request.get(path)).text()).match(/<figure/g) ?? []).length

  const html = await step("the HTML draws the first posts", async () => ({ cards: await drawn("/examples") }))
  check(html.cards > 0, `posts are in the HTML: ${html.cards}`)

  const full = await step("the rest arrive after", async () => {
    const answer = page.waitForResponse(POSTS)
    await page.goto("/examples")
    const { length } = await (await answer).json()
    await page.waitForTimeout(3_000)
    return { ...(await shown()), posts: length }
  })
  check(full.cards >= html.cards, `every card is drawn: ${full.cards} of ${full.posts} posts`)

  await page.route(POSTS, (route) => route.abort())
  const failed = await step("with the rest failing, a chip and a model still filter", async () => {
    await page.goto("/examples")
    await cards.first().waitFor()
    await page.waitForTimeout(500)
    await chip.click()
    await page.waitForURL(/category=/)
    await page.waitForFunction((id) => document.querySelectorAll("section[aria-labelledby^=examples-]").length === 1 && document.getElementById(id), CATEGORY)
    const afterChip = await shown()
    await model.click()
    await page.waitForURL(/models=/)
    await page.waitForTimeout(9_000)
    return { afterChip, afterModel: await shown() }
  })
  check(failed.afterChip.cards > 0, `the chip shows its posts: ${failed.afterChip.cards}`)
  check(failed.afterModel.sections.includes(CATEGORY), "the model's section shows, not an error")
}
