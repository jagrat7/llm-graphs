/**
 * The header's Graphs link returns to the chart the reader left. Opens a graph tab (TAB, a chip
 * label), removes models from its picks until three are left, goes to Examples through the header, and comes back
 * through Graphs: the chart should be the same tab with the same models.
 */
const TAB = process.env.TAB ?? "Video"

export default async function graphsLinkReturn({ page, step, check, cookies }) {
  const frame = page.locator('[data-chart-frame="loaded"]')
  const tabs = page.getByRole("navigation", { name: "Graphs by category" })
  const pages = page.getByRole("navigation", { name: "Pages" })
  const pickerButton = page.getByRole("button", { name: /^Models, \d+ selected/ })
  const chosen = page.getByRole("list", { name: "Selected models" })

  const settle = async () => {
    await frame.waitFor({ timeout: 60_000 }).catch(() => {})
    await page.waitForTimeout(900)
  }
  const state = async () => {
    const url = new URL(page.url())
    return {
      url: page.url(),
      x: url.searchParams.get("x"),
      y: url.searchParams.get("y"),
      models: url.searchParams.get("models"),
      chartDrawn: (await frame.count()) > 0,
      empty: await page
        .locator("[data-slot=empty-title]")
        .first()
        .textContent()
        .catch(() => null),
      picker: (await pickerButton.count()) > 0 ? await pickerButton.first().getAttribute("aria-label") : null,
      picked: (await cookies())["picked-models"],
    }
  }

  await step("open the graphs", async () => {
    await page.goto("/")
    await settle()
    await tabs.getByRole("link", { name: TAB, exact: true }).click()
    await settle()
    return state()
  })

  const picked = await step(`keep three ${TAB} models`, async () => {
    while ((await chosen.getByRole("listitem").count()) > 3) {
      await chosen.getByRole("button", { name: /^Remove / }).first().click()
      await page.waitForTimeout(300)
    }
    await page.waitForTimeout(900)
    return state()
  })
  check(picked.picker === "Models, 3 selected", `three models stay picked (got ${picked.picker})`)
  check(picked.chartDrawn, `the ${TAB} chart draws the picks`)

  await step("go to Examples", async () => {
    await pages.getByRole("link", { name: "Examples" }).click()
    await page.waitForURL(/\/examples/)
    await page.waitForTimeout(900)
    return state()
  })

  const back = await step("back through Graphs", async () => {
    await pages.getByRole("link", { name: "Graphs" }).click()
    await page.waitForURL((url) => url.pathname === "/")
    await settle()
    return state()
  })
  check(back.chartDrawn, "the chart draws after coming back")
  check(back.empty == null, `no empty state after coming back (got "${back.empty}")`)
  check(
    back.x === picked.x && back.y === picked.y,
    `the same ${TAB} graph comes back (${back.x}/${back.y} vs ${picked.x}/${picked.y})`,
  )
  check(back.picker === picked.picker, `the same picks come back (${back.picker} vs ${picked.picker})`)
}
