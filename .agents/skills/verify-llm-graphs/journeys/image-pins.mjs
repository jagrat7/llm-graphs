/**
 * The Image tab opens on its pinned models: Krea 2 Turbo and FLUX 3 Image Klein are plotted
 * without a pick, and listed as picked in the models popover. Also shows the dark theme, except
 * on a phone, whose theme switch is in the menu.
 * `BEFORE=1` checks they're absent, for a revision without the pins.
 */
const BEFORE = process.env.BEFORE === "1"
const PINNED = ["Krea 2 Turbo", "FLUX 3 Image Klein"]

export default async function imagePins({ page, step, check, cookies }) {
  const frame = page.locator('[data-chart-frame="loaded"]')

  const opened = await step("image tab opens", async () => {
    await page.goto("/?x=cost&y=score&ySource=designArena")
    await frame.waitFor({ timeout: 60_000 })
    await page.waitForTimeout(1500)
    return { picks: (await cookies())["picked-models"] }
  })
  check(opened.picks === null, "nothing was picked by the reader")

  const listed = await step("models popover", async () => {
    await page.getByRole("combobox", { name: "Models", exact: true }).click()
    await page.getByRole("option").first().waitFor()
    await page.waitForTimeout(500)
    const options = (await page.getByRole("option").allTextContents()).map((text) => text.trim())
    return { picked: options.filter((text) => /Remove/.test(text)) }
  })
  for (const name of PINNED) {
    const open = listed.picked.some((text) => text.includes(name))
    check(open !== BEFORE, `${name} ${BEFORE ? "is not" : "is"} open: ${JSON.stringify(listed.picked)}`)
  }
  await page.keyboard.press("Escape")

  const theme = page.getByRole("button", { name: "Switch to dark theme" })
  if (!(await theme.isVisible())) return
  await step("dark theme", async () => {
    await theme.click()
    await page.waitForTimeout(1200)
  })
}
