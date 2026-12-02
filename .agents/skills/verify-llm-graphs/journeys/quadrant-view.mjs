/**
 * The quadrant view: a `view=quadrant` link opens the scatter with both axes crossed in the
 * middle and each metric's plain words at the tips. Goes back to the plain scatter and into
 * the quadrant again through the Chart view switch, checking the link follows, then flips the
 * theme, downloads the share image, and loads the link on a phone. Override the chart with
 * QUERY, e.g. `QUERY='x=price&y=score' llmg browse quadrant-view.mjs`.
 */
const QUERY = process.env.QUERY ?? "x=cost&y=score&ySource=designArenaVideo&log=cost"

export default async function quadrantView({ page, step, check, saveDownload }) {
  const frame = page.locator('[data-chart-frame="loaded"]')
  const view = page.getByRole("group", { name: "Chart view" })
  const words = frame.locator('text[data-ts-key*="quadrant-"]')
  const rules = frame.locator('line[data-ts-key*="quadrant-"]')
  const link = `/?${QUERY}&view=quadrant`

  const readWords = async () => (await words.allTextContents()).map((text) => text.trim())
  const open = async () => {
    await page.goto(link)
    await frame.waitFor({ timeout: 60_000 })
    await words.first().waitFor({ timeout: 30_000 })
    await page.waitForTimeout(800)
  }

  const opened = await step("open a quadrant link", async () => {
    await open()
    return {
      url: page.url(),
      pressed: await view.getByRole("button", { name: "Quadrant" }).getAttribute("aria-pressed"),
      words: await readWords(),
      rules: await rules.count(),
      description: await frame.locator("svg.ts-chart desc").textContent(),
    }
  })
  check(opened.pressed === "true", "a quadrant link opens on the quadrant view")
  check(opened.words.length === 4, "all four tips are named")
  check(opened.rules === 2, "both axes cross the plot")
  check(opened.description.includes("quadrants"), "the description says the plot is split")

  const plain = await step("switch to the scatter", async () => {
    await view.getByRole("button", { name: "Scatter" }).click()
    await page.waitForTimeout(900)
    return { url: page.url(), words: await words.count() }
  })
  check(!plain.url.includes("view=quadrant"), "the plain scatter drops view from the link")
  check(plain.words === 0, "the plain scatter has no cross")

  const again = await step("back to the quadrant", async () => {
    await view.getByRole("button", { name: "Quadrant" }).click()
    await words.first().waitFor({ timeout: 10_000 })
    await page.waitForTimeout(900)
    return { url: page.url(), words: await readWords() }
  })
  check(again.url.includes("view=quadrant"), "choosing the quadrant writes it into the link")

  await step("dark theme", async () => {
    const toggle = page.getByRole("button", { name: "Switch to dark theme" })
    if (await toggle.count()) await toggle.click()
    await page.waitForTimeout(800)
    return { dark: await page.evaluate(() => document.documentElement.classList.contains("dark")) }
  })

  const image = await step("download the image", async () => {
    await page.getByRole("button", { name: "Share" }).click()
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 30_000 }),
      page.getByRole("menuitem", { name: /Download image/ }).click(),
    ])
    return { file: await saveDownload(download) }
  })
  check(Boolean(image.file), "the share menu saves an image of the quadrant")

  const phone = await step("phone", async () => {
    await page.setViewportSize({ width: 390, height: 844 })
    await open()
    await frame.scrollIntoViewIfNeeded()
    return {
      words: await readWords(),
      pageOverflow: await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      ),
    }
  })
  check(phone.words.length === 4, "the phone keeps all four tips")
  check(phone.pageOverflow === false, "the page itself never scrolls sideways")

  return { opened, again, phone }
}
