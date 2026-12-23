// Checks that the model search's suggestions can all be read above a phone's on-screen keyboard.
// Desktop Chromium has no keyboard, so this moves `visualViewport` through what a Pixel 9's
// Chrome was measured doing: the keyboard shortens it, then the page and the viewport both
// scroll to bring the field into view, which leaves less room beside the field than the list's
// own cap. Run it with --phone. Only a real browser proves the keyboard itself.

const SCREEN = { width: 412, height: 790 }
const ABOVE_KEYBOARD = 430
const FIELD_SCROLL = 65

export default async function ({ page, step, check }) {
  await page.addInitScript(() => {
    const real = window.visualViewport
    const fake = new EventTarget()
    let keyboard = null

    for (const key of ["width", "height", "offsetLeft", "offsetTop", "pageLeft", "pageTop", "scale"])
      Object.defineProperty(fake, key, { get: () => keyboard?.[key] ?? real[key] })
    for (const type of ["resize", "scroll"])
      real.addEventListener(type, () => fake.dispatchEvent(new Event(type)))
    Object.defineProperty(window, "visualViewport", { get: () => fake })
    window.moveViewport = (next) => {
      keyboard = next
      fake.dispatchEvent(new Event("resize"))
      fake.dispatchEvent(new Event("scroll"))
    }
  })

  await step("suggestions", async () => {
    await page.setViewportSize(SCREEN)
    await page.goto("/?x=cost&y=score&view=scatter")
    await page.locator('[data-chart-frame="loaded"]').waitFor()
    await page.getByPlaceholder("Search or browse models").tap()
    const popup = page.locator('[data-slot="combobox-content"]')
    await popup.waitFor()
    const offsetTop = SCREEN.height - ABOVE_KEYBOARD
    await page.evaluate((height) => window.moveViewport({ height, offsetTop: 0 }), ABOVE_KEYBOARD)
    await page.waitForTimeout(300)
    await page.evaluate((y) => window.scrollTo(0, y), FIELD_SCROLL)
    await page.evaluate((next) => window.moveViewport(next), { height: ABOVE_KEYBOARD, offsetTop })
    await page.waitForTimeout(600)

    const box = await popup.boundingBox()
    const last = await page.locator('[data-slot="combobox-list"]').evaluate((list) => {
      list.scrollTo(0, list.scrollHeight)
      return [...list.querySelectorAll("[role=option]")].at(-1).getBoundingClientRect().bottom
    })
    const seen = { popup: [box.y, box.y + box.height], last, screen: [offsetTop, SCREEN.height] }
    check(box.height < 224, `the keyboard leaves less than the list's cap ${JSON.stringify(seen)}`)
    check(
      box.y >= offsetTop && box.y + box.height <= SCREEN.height,
      `the list is above the keyboard ${JSON.stringify(seen)}`,
    )
    check(last <= box.y + box.height, `its last row scrolls into sight ${JSON.stringify(seen)}`)
    return seen
  })
}
