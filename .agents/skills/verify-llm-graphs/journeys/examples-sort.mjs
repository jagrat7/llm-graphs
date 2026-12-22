/**
 * The examples page's sort: Newest by default, Most liked from the menu beside the model
 * filter, kept in the link through a reload, a tab change and Clear. Every model's posts mix in
 * each category, in the picked order. Checked on desktop and a phone, light and dark. The order
 * is read from the posts' own dates and like counts, so it needs the fixture:
 * `X_POSTS_FIXTURE=$PWD/dev/bombadil/x-posts.json llmg up`.
 */
import { readFileSync } from "node:fs"

const FIXTURE = process.env.X_POSTS_FIXTURE ?? "dev/bombadil/x-posts.json"
const fixture = JSON.parse(readFileSync(FIXTURE, "utf8"))
const byUrl = new Map(fixture.posts.map((post) => [post.url, post]))
const scoreOf = (post) => (post.source === "hn" ? post.points : post.likes)

export default async function examplesSort({ page, step, check }) {
  const sortMenu = page.getByRole("combobox", { name: "Sort posts" })
  const shown = () => sortMenu.locator('[data-slot="select-value"]').textContent().then((t) => t.trim())
  const choose = async (label) => {
    await sortMenu.click()
    await page.getByRole("option", { name: label }).click()
  }
  // The page redraws a moment after the link changes.
  const settle = (label) =>
    page
      .waitForFunction(
        (label) =>
          document
            .querySelector('[aria-label="Sort posts"] [data-slot="select-value"]')
            ?.textContent.trim() === label,
        label,
        { timeout: 3000 },
      )
      .catch(() => null)
  // A control clicked before the page hydrates has no handler yet, so the click is lost.
  const hydrated = () => page.waitForLoadState("networkidle")
  // Each category's posts in page order, found by the link to the post the card holds.
  const sections = () =>
    page.locator("section[id]").evaluateAll((all, urls) =>
      all.map((section) => ({
        id: section.id,
        urls: Array.from(section.querySelectorAll("figure"), (figure) =>
          Array.from(figure.querySelectorAll("a[href]"), (a) => a.href).find((href) =>
            urls.includes(href),
          ),
        ).filter(Boolean),
      })),
    [...byUrl.keys()])
  const ordered = (list, key) => list.every((url, i) => i === 0 || key(byUrl.get(list[i - 1])) >= key(byUrl.get(url)))
  const models = (list) => new Set(list.map((url) => byUrl.get(url)))
  const groupOf = new Map(
    fixture.groups.flatMap((group) => group.posts.map((id) => [id, group.models.join()])),
  )
  const modelOrder = (list) => list.map((url) => groupOf.get(byUrl.get(url).id))
  const interleaved = (list) => {
    const order = modelOrder(list)
    return order.some((model, i) => i > 1 && order.indexOf(model) < i - 1 && order[i - 1] !== model)
  }

  await step("newest by default", async () => {
    await page.goto("/examples")
    await hydrated()
    await sortMenu.waitFor()
    await page.waitForTimeout(1000)
    check((await shown()) === "Newest", "Newest is shown")
    const all = await sections()
    check(all.length > 3, `sections shown: ${all.length}`)
    for (const { id, urls } of all) check(ordered(urls, (post) => Date.parse(post.postedAt)), `${id} newest first`)
    check(all.some(({ urls }) => interleaved(urls)), "some category mixes models")
    return all.map(({ id, urls }) => ({ id, models: modelOrder(urls) }))
  })

  await step("most liked", async () => {
    await choose("Most liked")
    await page.waitForURL(/sort=liked/)
    await settle("Most liked")
    check((await shown()) === "Most liked", "Most liked is shown")
    const all = await sections()
    for (const { id, urls } of all) check(ordered(urls, scoreOf), `${id} most liked first`)
    return all.map(({ id, urls }) => ({ id, scores: urls.map((url) => scoreOf(byUrl.get(url))) }))
  })

  await step("reload keeps it", async () => {
    await page.reload()
    await hydrated()
    await sortMenu.waitFor()
    check((await shown()) === "Most liked", "Most liked after reload")
  })

  await step("tab and clear keep it", async () => {
    await page.getByRole("navigation", { name: "Examples by category" }).getByRole("link", { name: "Image" }).click()
    await page.waitForURL(/category=image/)
    await hydrated()
    check(/sort=liked/.test(page.url()), `tab keeps the sort: ${page.url()}`)
    await page.getByRole("button", { name: "Clear filter" }).click()
    await page.waitForURL((url) => !url.searchParams.has("category"))
    check(/sort=liked/.test(page.url()), `clear keeps the sort: ${page.url()}`)
    return page.url()
  })

  await step("back to newest", async () => {
    await choose("Newest")
    await page.waitForURL((url) => !url.searchParams.has("sort"))
    await settle("Newest")
    check((await shown()) === "Newest", "Newest is shown")
    const all = await sections()
    for (const { id, urls } of all) check(ordered(urls, (post) => Date.parse(post.postedAt)), `${id} newest first again`)
  })

  await step("dark desktop", async () => {
    await page.getByRole("button", { name: "Switch to dark theme" }).click()
    await page.waitForTimeout(800)
  })

  await step("menu open", async () => {
    await sortMenu.click()
    await page.getByRole("option", { name: "Most liked" }).waitFor()
    await page.waitForTimeout(300)
  })

  const fits = () =>
    page.evaluate(() => {
      const group = document.querySelector('[aria-label="Sort posts"]').getBoundingClientRect()
      const field = document.querySelector('[data-slot="input-group"]').getBoundingClientRect()
      return {
        sideways: document.documentElement.scrollWidth > window.innerWidth,
        sortRight: group.right,
        fieldWidth: field.width,
        sameRow: Math.abs(group.top - field.top) <= 1,
        width: window.innerWidth,
      }
    })

  await step("phone dark", async () => {
    await page.keyboard.press("Escape")
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto("/examples?sort=liked")
    await hydrated()
    await sortMenu.waitFor()
    await page.waitForTimeout(800)
    const layout = await fits()
    check(!layout.sideways, "no sideways scroll")
    check(layout.sortRight <= layout.width - 15, `sort inside the gutter: ${JSON.stringify(layout)}`)
    check(layout.sameRow && layout.fieldWidth > 200, `filter and sort share a row: ${JSON.stringify(layout)}`)
    return layout
  })

  await step("phone light", async () => {
    await page.getByRole("button", { name: "Examples menu" }).click()
    await page.getByRole("switch", { name: "Dark theme" }).click()
    await page.keyboard.press("Escape")
    await page.waitForTimeout(800)
    return fits()
  })
}
