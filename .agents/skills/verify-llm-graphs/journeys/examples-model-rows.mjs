/**
 * The model rows beside the examples are buttons that add to and drop from the filter, and the
 * page gives a crawler no link to a combination of models. Needs example posts (`DATABASE_URL`).
 */
export default async function examplesModelRows({ page, step, check }) {
  const row = (at) => page.locator("main section button[data-model]").nth(at)
  const picked = () => JSON.parse(new URL(page.url()).searchParams.get("models") ?? "[]")

  const links = await step("no link filters by model", async () => {
    const html = await (await page.request.get("/examples")).text()
    return {
      toModels: (html.match(/href="\/examples\?models/g) ?? []).length,
      rows: (html.match(/<button[^>]*data-model=/g) ?? []).length,
    }
  })
  check(links.rows > 1, `the page lists models: ${links.rows}`)
  check(links.toModels === 0, "none of them is a link")

  const added = await step("two rows add up", async () => {
    await page.goto("/examples?category=coding")
    await row(0).waitFor({ timeout: 60_000 })
    await page.waitForTimeout(1_500)
    const models = [await row(0).getAttribute("data-model"), await row(1).getAttribute("data-model")]
    await row(0).click()
    await page.waitForURL(/models=/, { timeout: 5_000 })
    await row(1).focus()
    await page.keyboard.press("Enter")
    await page.waitForFunction(() => /%2C|,/.test(new URL(location.href).search.split("models=")[1]))
    return { models, picked: picked(), pressed: await row(0).getAttribute("aria-pressed") }
  })
  check(
    added.models.every((model) => added.picked.includes(model)) && added.picked.length === 2,
    `the link lists both: ${added.picked}`,
  )
  check(added.pressed === "true", "a picked row reads as pressed")

  const dropped = await step("a second press drops one", async () => {
    await row(0).click()
    await page.waitForFunction(() => !/%2C/.test(location.search.split("models=")[1]))
    return { picked: picked() }
  })
  check(dropped.picked.join() === added.models[1], `one is left: ${dropped.picked}`)
}
