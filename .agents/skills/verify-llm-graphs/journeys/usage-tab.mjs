/**
 * The Usage page: it loads on the combined board, switches to Mentions (Bluesky and Hacker News
 * post counts, added up under All, each site in the via select), disables Mentions once a
 * category chip is picked, lists the sources in the via select and filters the list with the
 * model picker. Reads the live sources, so the run needs
 * `OPENROUTER_API_KEY` and network. Name the category chip with CHIP (its label).
 */
const CHIP = process.env.CHIP ?? "Image"

export default async function usageTab({ page, step, check }) {
  const rows = page.locator("section ol > li, main ol > li")
  const measure = page.getByRole("group", { name: "Measure" })
  const via = page.getByRole("combobox", { name: "Usage source" })
  const picker = page.getByPlaceholder("Search models")
  const nav = page.getByRole("navigation", { name: "Usage by category" })

  /** A click made before the page hydrates does nothing, so it is repeated until the link moves. */
  const clickUntilUrl = async (target, pattern) => {
    for (let attempt = 0; attempt < 8; attempt++) {
      await target.click()
      if (await page.waitForURL(pattern, { timeout: 3_000 }).then(() => true, () => false)) return
    }
    throw new Error(`the link never matched ${pattern}`)
  }
  const names = () =>
    rows.evaluateAll((items) =>
      items.map((item) => item.querySelector("button")?.getAttribute("aria-label") ?? ""),
    )
  const measureState = async () => ({
    api: await measure.getByRole("button", { name: "API usage" }).getAttribute("aria-pressed"),
    mentions: await measure.getByRole("button", { name: "Mentions" }).getAttribute("aria-pressed"),
    mentionsDisabled: await measure
      .getByRole("button", { name: "Mentions" })
      .evaluate((node) => node.hasAttribute("disabled") || node.getAttribute("aria-disabled") === "true"),
  })

  const loaded = await step("the usage page loads on the combined board", async () => {
    await page.goto("/usage")
    await nav.waitFor({ timeout: 60_000 })
    await rows.first().waitFor({ timeout: 30_000 })
    return {
      url: page.url(),
      rows: (await names()).length,
      first: (await names())[0],
      via: (await via.textContent())?.trim(),
      ...(await measureState()),
    }
  })
  check(loaded.rows > 0, "the list has rows")
  check(loaded.mentions === "false" && !loaded.mentionsDisabled, "Mentions is offered, not on")
  check(loaded.via?.startsWith("All"), `the via select reads All: ${loaded.via}`)

  const mentions = await step("Mentions shows post counts", async () => {
    await clickUntilUrl(measure.getByRole("button", { name: "Mentions" }), /measure=mentions/)
    await measure
      .getByRole("button", { name: "Mentions" })
      .and(page.locator('[aria-pressed="true"]'))
      .waitFor({ timeout: 10_000 })
      .catch(() => {})
    await rows.first().waitFor()
    return {
      url: page.url(),
      rows: (await names()).length,
      first: (await names())[0],
      pressed: (await measureState()).mentions,
      via: (await via.textContent())?.trim(),
      sites: await (async () => {
        await via.click()
        await page.getByRole("option").first().waitFor()
        const offered = await page.getByRole("option").allTextContents()
        await page.keyboard.press("Escape")
        return offered.map((text) => text.trim())
      })(),
    }
  })
  check(mentions.pressed === "true", "Mentions is on")
  check(mentions.via?.startsWith("All"), `the via select reads All: ${mentions.via}`)
  check(
    ["All", "Bluesky", "Hacker News"].every((site) =>
      mentions.sites.some((text) => text.startsWith(site)),
    ),
    `the via select offers All, Bluesky and Hacker News: ${mentions.sites.join(", ")}`,
  )
  check(
    /, \d[\d,.]*(, on .+)?$/.test(mentions.first),
    `a row ends in a post count: ${mentions.first}`,
  )

  const chip = await step(`the ${CHIP} chip disables Mentions`, async () => {
    await page.goto("/usage")
    await rows.first().waitFor()
    await clickUntilUrl(nav.getByRole("link", { name: CHIP }), /category=/)
    await rows.first().waitFor()
    return { url: page.url(), ...(await measureState()), rows: (await names()).length }
  })
  check(chip.mentionsDisabled, "Mentions is disabled with a category chosen")
  check(chip.api === "true", "API usage stays on")

  const options = await step("the via select lists the sources", async () => {
    await via.click()
    await page.getByRole("option").first().waitFor()
    const listed = await page
      .getByRole("option")
      .evaluateAll((items) =>
        items.map((item) => ({
          text: item.textContent?.trim() ?? "",
          disabled: item.getAttribute("aria-disabled") === "true",
        })),
      )
    await page.keyboard.press("Escape")
    return { listed }
  })
  check(options.listed.length > 1, "the select lists more than one option")
  check(options.listed[0]?.text.startsWith("All"), "the first option is All")
  check(
    options.listed.some((option) => option.disabled && option.text.includes("no data")),
    "a source without a board for this category is disabled, saying no data",
  )

  const filtered = await step("the model picker filters the list", async () => {
    await page.goto("/usage")
    await rows.first().waitFor()
    const before = (await names()).length
    for (let attempt = 0; attempt < 8; attempt++) {
      await picker.click()
      const shown = await page
        .locator('[data-slot="combobox-item"]')
        .first()
        .waitFor({ timeout: 3_000 })
        .then(() => true, () => false)
      if (shown) break
    }
    const first = page.locator('[data-slot="combobox-item"]').first()
    const name = await first
      .locator('[data-slot="model-picker-option-name"]')
      .textContent()
    await first.click()
    await page.waitForTimeout(600)
    await page.keyboard.press("Escape")
    return { before, after: (await names()).length, name, url: page.url() }
  })
  check(filtered.after === 1, `one pick leaves one row: ${filtered.after} of ${filtered.before}`)
  check(filtered.before > filtered.after, "the pick narrowed the list")
  check(new URL(filtered.url).searchParams.has("models"), "the link carries the pick")
}
