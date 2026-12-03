/**
 * The 3D chart's optimal corner: a faint box in the success colour over the better half of
 * every axis with a better end, and an "Optimal" word inside it. Opens a cost × score × price
 * cube, checks the word shows in `--success`, flips to dark, looks from the front, where the
 * box reads as the best quadrant, and downloads the share image. `BEFORE=1` only takes the
 * pictures, for a revision without the corner. Override the chart with QUERY.
 */
const QUERY = process.env.QUERY ?? "x=cost&y=score&z=price"
const BEFORE = process.env.BEFORE === "1"

export default async function optimalCorner({ page, step, check, saveDownload }) {
  const frame = page.locator('[data-chart-frame="loaded"]')
  const word = frame.locator("div", { hasText: /^Optimal$/ })
  const read = async () => {
    if ((await word.count()) === 0) return { shown: false }
    return word.first().evaluate((node) => {
      // Computed colours keep their own syntax (oklch against rgb), so paint both to compare.
      const context = document.createElement("canvas").getContext("2d")
      const rgb = (color) => {
        context.clearRect(0, 0, 1, 1)
        context.fillStyle = color
        context.fillRect(0, 0, 1, 1)
        return Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3)).join(",")
      }
      const success = getComputedStyle(document.documentElement).getPropertyValue("--success")
      return {
        shown: Number(getComputedStyle(node).opacity) > 0.5,
        color: rgb(getComputedStyle(node).color),
        success: rgb(success.trim()),
      }
    })
  }

  const light = await step("open a 3D link", async () => {
    await page.goto(`/?${QUERY}`)
    await frame.waitFor({ timeout: 60_000 })
    await page.waitForTimeout(2500)
    return read()
  })
  if (!BEFORE) {
    check(light.shown, "the Optimal word shows in the cube")
    check(light.color === light.success, "the word takes the success colour")
  }

  const dark = await step("dark theme", async () => {
    await page.getByRole("button", { name: "Switch to dark theme" }).click()
    await page.waitForTimeout(1200)
    return read()
  })
  if (!BEFORE) {
    check(dark.shown, "the word stays in dark")
    check(dark.color === dark.success && dark.success !== light.success, "dark has its own success")
  }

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
