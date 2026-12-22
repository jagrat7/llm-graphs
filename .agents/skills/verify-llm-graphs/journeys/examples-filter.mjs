/**
 * The examples page's model filter offers only the models of the category tab picked above it,
 * plus any model already picked, which stays listed so it can be removed. With no tab it offers
 * every model. Needs example posts: start the run with
 * `X_POSTS_FIXTURE=$PWD/dev/bombadil/x-posts.json`. Name the tab with CATEGORY (its key) and a
 * model from another tab with OTHER (an entry id). `BEFORE=1` only takes the pictures.
 */
const CATEGORY = process.env.CATEGORY ?? "video"
const OTHER = process.env.OTHER ?? "claude-opus-5-5"
const BEFORE = process.env.BEFORE === "1"

export default async function examplesFilter({ page, step, check }) {
  const input = page.getByPlaceholder("Filter by model")

  const offered = async () => {
    await input.click()
    await page.locator('[data-slot="combobox-item"]').first().waitFor({ timeout: 10_000 })
    await page.waitForTimeout(300)
    return page.locator('[data-slot="combobox-item"]').evaluateAll((items) =>
      items.map((item) => ({
        name: item.querySelector('[data-slot="model-picker-option-name"]')?.textContent ?? "",
        picked: item.getAttribute("aria-selected") === "true",
      })),
    )
  }
  const tabModels = (key) =>
    page
      .locator(`section[id="${key}"] ul button .truncate`)
      .evaluateAll((names) => names.map((name) => name.textContent ?? ""))
  const open = async (path) => {
    await page.goto(path)
    await page.getByRole("navigation", { name: "Examples by category" }).waitFor()
    await page.waitForTimeout(800)
  }

  const all = await step("every tab: the filter offers every model", async () => {
    await open("/examples")
    return { offered: await offered() }
  })

  const tab = await step(`the ${CATEGORY} tab: the filter offers its models`, async () => {
    await page.keyboard.press("Escape")
    await open(`/examples?category=${CATEGORY}`)
    return { inTab: await tabModels(CATEGORY), offered: await offered() }
  })

  const crossed = await step(`a pick from another tab stays listed on ${CATEGORY}`, async () => {
    await page.keyboard.press("Escape")
    const models = encodeURIComponent(JSON.stringify([OTHER]))
    await open(`/examples?category=${CATEGORY}&models=${models}`)
    return { offered: await offered() }
  })
  if (BEFORE) return

  check(tab.offered.length > 0, "the tab offers models")
  check(
    tab.offered.every((option) => tab.inTab.includes(option.name)),
    `every model offered on ${CATEGORY} has posts there: ${tab.offered.map((o) => o.name)}`,
  )
  check(tab.offered.length === tab.inTab.length, "every model of the tab is offered")
  check(all.offered.length > tab.offered.length, "the tab offers fewer models than every tab")

  const picked = crossed.offered.filter((option) => option.picked)
  check(picked.length === 1, `the pick from another tab is offered, as picked: ${picked.length}`)
  check(crossed.offered.length === tab.offered.length + 1, "the pick is listed beside the tab's")

  const removed = await step("the pick from another tab can be removed", async () => {
    await page.getByRole("option", { name: new RegExp(picked[0].name) }).click()
    await page.waitForTimeout(600)
    await page.keyboard.press("Escape")
    return { url: page.url(), offered: await offered() }
  })
  check(!new URL(removed.url).searchParams.has("models"), "removing it clears the link's models")
  check(removed.offered.length === tab.offered.length, "once removed it leaves the list")
}
