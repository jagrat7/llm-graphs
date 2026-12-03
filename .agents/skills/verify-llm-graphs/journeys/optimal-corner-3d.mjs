/**
 * The 3D chart's optimal corner: a faint wash of the success colour, with no outline and no
 * label, over the better half of every axis with a better end. It lives in WebGL, so the
 * pictures are the proof; the checks cover what the DOM can say: the cube is drawn, the
 * theme resolves `--success` in light and dark, and no word labels the corner. Opens a
 * cost × score × context cube, flips to dark, looks from the front, where the wash reads as
 * the best quadrant, and downloads the share image. `BEFORE=1` only takes the pictures, for a
 * revision without the corner. Override the chart with QUERY.
 */
const QUERY = process.env.QUERY ?? "x=cost&y=score&z=context"
const BEFORE = process.env.BEFORE === "1"

export default async function optimalCorner({ page, step, check, saveDownload }) {
  const frame = page.locator('[data-chart-frame="loaded"]')
  const read = () =>
    page.evaluate(() => ({
      canvas: document.querySelector("[data-chart-frame] canvas") != null,
      success: getComputedStyle(document.documentElement).getPropertyValue("--success").trim(),
      labelled: Array.from(document.querySelectorAll("[data-chart-frame] div")).some(
        (node) => node.textContent.trim() === "Optimal",
      ),
    }))

  const light = await step("open a 3D link", async () => {
    await page.goto(`/?${QUERY}`)
    await frame.waitFor({ timeout: 60_000 })
    await page.waitForTimeout(2500)
    return read()
  })
  check(light.canvas, "the cube is drawn")
  if (!BEFORE) {
    check(light.success !== "", "the theme defines --success")
    check(!light.labelled, "no word labels the corner")
  }

  const dark = await step("dark theme", async () => {
    await page.getByRole("button", { name: "Switch to dark theme" }).click()
    await page.waitForTimeout(1200)
    return read()
  })
  if (!BEFORE) check(dark.success !== light.success, "dark has its own success")

  await step("front view", async () => {
    await frame.getByRole("button", { name: "Front", exact: true }).click()
    await page.waitForTimeout(1200)
    return read()
  })

  if (BEFORE) return

  await step("download the share image", async () => {
    await frame.getByRole("button", { name: "Perspective", exact: true }).click()
    await page.waitForTimeout(1000)
    await frame.getByRole("button", { name: "Share", exact: true }).click()
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("menuitem", { name: /Download image/ }).click(),
    ])
    return { file: await saveDownload(download) }
  })
}
