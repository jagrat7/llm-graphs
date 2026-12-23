/**
 * The Usage page downloads only what it shows: its HTML holds the boards on screen, and the
 * others follow once the browser is idle, so Mentions, a source and a chip still open with the
 * network cut. A link to a board other than the first carries that board's rows. Needs
 * `OPENROUTER_API_KEY` and network.
 */
export default async function usageBoards({ page, step, check }) {
  const rows = page.locator("main ol > li")
  const measure = page.getByRole("group", { name: "Measure" })
  const heading = () => page.locator("main section").first().getAttribute("aria-label")
  const htmlOf = async (path) => (await page.request.get(path)).text()
  const seriesIn = (html) => (html.match(/series:/g) ?? []).length

  const sent = await step("the HTML holds one board, with its rows", async () => {
    const all = await htmlOf("/usage")
    const mentions = await htmlOf("/usage?measure=mentions")
    return {
      series: seriesIn(all),
      mentionsSeries: seriesIn(mentions),
      rows: (all.match(/aria-label="\d+\. /g) ?? []).length,
      mentionsRows: (mentions.match(/aria-label="\d+\. /g) ?? []).length,
    }
  })
  check(sent.series > 0 && sent.rows > 0, `the first board is in the HTML: ${sent.rows} rows`)
  check(sent.mentionsRows > 0, `a link to Mentions has its rows: ${sent.mentionsRows}`)
  check(sent.mentionsSeries === 0, "a link to Mentions carries no API board")

  let arrived = 0
  page.on("requestfinished", (request) => {
    if (request.url().includes("/_serverFn/")) arrived += 1
  })
  const idle = await step("the other boards arrive once idle", async () => {
    await page.goto("/usage")
    await rows.first().waitFor({ timeout: 60_000 })
    await page.waitForTimeout(6_000)
    const boards = arrived
    await page.waitForTimeout(3_000)
    return { boards, later: arrived - boards }
  })
  check(idle.boards > 1, `the others were downloaded: ${idle.boards}`)
  check(idle.later === 0, "each only once")
  const first = await heading()

  await page.context().setOffline(true)
  const switched = await step("Mentions opens with the network cut", async () => {
    await measure.getByRole("button", { name: "Mentions" }).click()
    await page.waitForURL(/measure=mentions/, { timeout: 5_000 })
    await rows.first().waitFor()
    return { heading: await heading(), rows: await rows.count() }
  })
  check(switched.heading !== first && switched.rows > 0, `it shows posts: ${switched.heading}`)

  const chip = await step("so does a chip", async () => {
    await measure.getByRole("button", { name: "API usage" }).click()
    await page.waitForURL((url) => !url.searchParams.has("measure"), { timeout: 5_000 })
    await page.locator('nav[aria-label="Usage by category"] [data-category="image"]').click()
    await page.waitForURL(/category=/, { timeout: 5_000 })
    await page.locator('main section[aria-label*="image" i]').first().waitFor({ timeout: 5_000 })
    await rows.first().waitFor()
    return { heading: await heading(), rows: await rows.count() }
  })
  check(/image/i.test(chip.heading) && chip.rows > 0, `it shows the image board: ${chip.heading}`)
  await page.context().setOffline(false)
}
