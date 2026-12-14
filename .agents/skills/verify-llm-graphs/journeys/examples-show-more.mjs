// The Examples page caps each section with Show more. Needs posts: a fresh run keeps them in
// memory, so first send a model's post links to the run's own MCP (`submit_posts` with `from`
// on <url>/api/mcp with `Authorization: Bearer $MCP_SECRET`) until at least one section overflows.

const sectionWithToggle = async (page) => {
  for (const section of await page.locator("section[aria-labelledby^=examples-]").all()) {
    if ((await section.getByRole("button", { name: /Show (more|less)/ }).count()) > 0) return section
  }
  return null
}

const parts = (section) => ({
  toggle: section.getByRole("button", { name: /Show (more|less)/ }),
  box: section.locator("[data-open]"),
})

const capHeight = (section) =>
  section.locator("[aria-hidden=true].fixed").evaluate((el) => el.getBoundingClientRect().height)

const settle = (page) => page.waitForTimeout(400)

async function freshSection(page, check) {
  await page.goto("/examples", { waitUntil: "networkidle" })
  const section = await sectionWithToggle(page)
  check(section, "a section overflows its cap (submit more posts if not)")
  return section
}

export default async function ({ page, step, check }) {
  await step("closed", async () => {
    const section = await freshSection(page, check)
    const { toggle, box } = parts(section)
    const cap = await capHeight(section)
    const height = await box.evaluate((el) => el.getBoundingClientRect().height)
    check(Math.abs(height - cap) < 2, `box is capped (${height} vs ${cap})`)
    check((await toggle.getAttribute("aria-expanded")) === "false", "starts closed")
    return { cap, height }
  })

  await step("open-pins-show-less", async () => {
    const section = await freshSection(page, check)
    const { toggle, box } = parts(section)
    await toggle.click()
    check((await toggle.getAttribute("aria-expanded")) === "true", "opens")
    const viewport = page.viewportSize().height
    // Park the open box's end 200 px below the window, so the toggle's own spot is off screen
    // while the section still fills it. Pinning is only visible in a section that tall.
    const { top, bottom } = await box.evaluate((el) => {
      const r = el.getBoundingClientRect()
      return { top: r.top + scrollY, bottom: r.bottom + scrollY }
    })
    check(bottom - top > viewport + 200, `the open section is taller than the window (${bottom - top} px)`)
    await page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), bottom - viewport - 200)
    await settle(page)
    const rect = await toggle.boundingBox()
    check(rect.y + rect.height <= viewport && rect.y > viewport - 120, "Show less rides the bottom")
    return { toggleTop: Math.round(rect.y), openHeight: Math.round(bottom - top) }
  })

  await step("close-from-deep-keeps-toggle-in-view", async () => {
    const id = await page
      .locator("section", { has: page.getByRole("button", { name: "Show less" }) })
      .getAttribute("aria-labelledby")
    const section = page.locator(`section[aria-labelledby=${id}]`)
    const { toggle } = parts(section)
    await toggle.click()
    await settle(page)
    const header = await page.evaluate(() => document.querySelector("header").getBoundingClientRect().bottom)
    const box = await toggle.boundingBox()
    const viewport = page.viewportSize().height
    check(box.y >= header && box.y + box.height <= viewport, `toggle in view below the header (${box.y}, header ${header})`)
    const nextTop = await section.evaluate((el) => el.nextElementSibling?.getBoundingClientRect().top ?? null)
    check(nextTop == null || nextTop < viewport, "next section is on screen")
    return { toggleTop: Math.round(box.y), header: Math.round(header), nextTop }
  })

  await step("close-near-top-does-not-jump", async () => {
    const section = await freshSection(page, check)
    const { toggle } = parts(section)
    await toggle.click()
    const before = await page.evaluate(() => scrollY)
    await toggle.click()
    await settle(page)
    const after = await page.evaluate(() => scrollY)
    check(Math.abs(after - before) < 2, `no jump (${before} -> ${after})`)
  })

  await step("close-behind-header-moves-under-it", async () => {
    const section = await freshSection(page, check)
    const { toggle } = parts(section)
    const closedTop = await toggle.evaluate((el) => el.getBoundingClientRect().top + scrollY)
    await toggle.click()
    // Scroll so the closed toggle would sit 20 px from the top, behind the sticky header.
    await page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), closedTop - 20)
    await settle(page)
    await toggle.click()
    await settle(page)
    const header = await page.evaluate(() => document.querySelector("header").getBoundingClientRect().bottom)
    const rect = await toggle.boundingBox()
    // Near the end of the page the browser can't scroll far enough to line the toggle up.
    const atEnd = await page.evaluate(() => scrollY + innerHeight >= document.documentElement.scrollHeight - 1)
    check(
      rect.y >= header && (rect.y <= header + 40 || atEnd),
      `toggle moved under the header (${rect.y}, header ${header}, page end ${atEnd})`,
    )
    return { toggleTop: Math.round(rect.y), header: Math.round(header), atEnd }
  })

  await step("tab-past-the-cap-opens", async () => {
    const section = await freshSection(page, check)
    const { toggle, box } = parts(section)
    await box.locator("a, button").first().focus()
    let presses = 0
    while ((await toggle.getAttribute("aria-expanded")) === "false" && presses < 80) {
      await page.keyboard.press("Tab")
      presses += 1
    }
    check((await toggle.getAttribute("aria-expanded")) === "true", "tabbing past the cap opens")
    await settle(page)
    const focused = await page.evaluate(() => {
      const r = document.activeElement.getBoundingClientRect()
      return { top: Math.round(r.top), bottom: Math.round(r.bottom), inBox: !!document.activeElement.closest("[data-open]") }
    })
    check(focused.inBox && focused.top >= 0 && focused.bottom <= page.viewportSize().height, "focused post is on screen")
    return { presses, focused }
  })

  await step("keyboard-open-moves-focus", async () => {
    const section = await freshSection(page, check)
    const { toggle } = parts(section)
    await toggle.focus()
    await page.keyboard.press("Enter")
    check((await toggle.getAttribute("aria-expanded")) === "true", "Enter opens")
    const inBox = await page.evaluate(() => !!document.activeElement.closest("[data-open]"))
    check(inBox, "focus moved into the revealed posts")
    await page.keyboard.press("Tab")
    check(await page.evaluate(() => !!document.activeElement.closest("[data-open]")), "next Tab stays in the posts")
  })

  // The browser's Find bar can't be driven from Playwright, and headless `window.find` selects
  // without scrolling. Find reveals a match by scrolling its ancestors, as scrollIntoView does.
  await step("find-style-scroll-reveals-a-hidden-caption", async () => {
    const section = await freshSection(page, check)
    const { toggle, box } = parts(section)
    const match = await box.evaluate((el) => {
      const edge = el.getBoundingClientRect().bottom
      const caption = [...el.querySelectorAll("figcaption p")].find((p) => p.getBoundingClientRect().top > edge + 200)
      if (!caption) return null
      caption.dataset.match = ""
      caption.scrollIntoView({ block: "center", behavior: "instant" })
      return caption.textContent.trim().slice(0, 40)
    })
    check(match, "a caption sits below the cap")
    await settle(page)
    check((await toggle.getAttribute("aria-expanded")) === "true", "scrolling the closed box opens it")
    const rect = await box.locator("[data-match]").boundingBox()
    check(rect.y >= 0 && rect.y + rect.height <= page.viewportSize().height, "the match stays on screen")
    return { match, top: Math.round(rect.y) }
  })

  await step("filter-and-resize-track-the-live-cap", async () => {
    for (const section of await page.locator("section[aria-labelledby^=examples-]").all()) {
      const links = section.locator("ul a")
      for (let index = 0; index < (await links.count()); index++) {
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto("/examples", { waitUntil: "networkidle" })
        const { toggle, box } = parts(section)
        if ((await toggle.count()) === 0) break
        await toggle.click()
        await links.nth(index).click()
        await page.waitForTimeout(800)
        const height = await box.evaluate((el) => el.firstElementChild.getBoundingClientRect().height)
        const cap = await capHeight(section)
        // Wanted: open content that fits now but not under the cap of a 300 px tall window.
        if (height > cap || height <= 240) continue
        check((await toggle.count()) === 0, `no toggle once the open section fits (${height} <= ${cap})`)
        await page.setViewportSize({ width: 1440, height: 300 })
        await settle(page)
        const smallCap = await capHeight(section)
        check((await toggle.count()) === 1, `Show less returns when the window's cap (${smallCap}) drops below ${height}`)
        await page.setViewportSize({ width: 1440, height: 900 })
        return { height: Math.round(height), cap, smallCap }
      }
    }
    check(false, "no model's posts fit between the two caps")
  })

  await step("phone", async () => {
    await page.setViewportSize({ width: 390, height: 844 })
    await freshSection(page, check)
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    check(sideways <= 0, "no sideways scroll")
    await page.setViewportSize({ width: 1440, height: 900 })
  })
}
