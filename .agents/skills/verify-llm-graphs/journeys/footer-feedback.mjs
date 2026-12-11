/**
 * The footer's Feedback link: on a desktop and a phone it sits after GitHub and opens a new
 * issue on the repo in a new tab. Saves a crop of the footer at each width to SHOTS (a
 * directory) as `<TAG>-desktop.png` and `<TAG>-phone.png`. `BEFORE=1` only takes the crops,
 * for a revision without the link.
 */
const SHOTS = process.env.SHOTS
const TAG = process.env.TAG ?? "after"
const BEFORE = process.env.BEFORE === "1"

export default async function footerFeedback({ page, step, check }) {
  const footer = page.locator("footer.mt-auto")
  const nav = footer.getByRole("navigation", { name: "About" })

  for (const [label, size] of [
    ["desktop", { width: 1440, height: 900 }],
    ["phone", { width: 390, height: 844 }],
  ]) {
    await step(`footer on ${label}`, async () => {
      await page.setViewportSize(size)
      await page.goto("/")
      await page.locator('[data-chart-frame="loaded"]').waitFor({ timeout: 60_000 })
      await footer.scrollIntoViewIfNeeded()
      if (SHOTS) await footer.screenshot({ path: `${SHOTS}/${TAG}-${label}.png` })
      const links = await nav.getByRole("link").evaluateAll((nodes) =>
        nodes.map((node) => ({
          name: node.getAttribute("aria-label") ?? node.textContent.trim(),
          href: node.getAttribute("href"),
          target: node.getAttribute("target"),
          visible: node.getBoundingClientRect().width > 0,
        })),
      )
      if (!BEFORE) {
        const feedback = links.find((link) => link.name === "Send feedback")
        check(feedback, `${label}: no Send feedback link in ${JSON.stringify(links)}`)
        check(
          feedback.href === "https://github.com/jagrat7/llm-graphs/issues/new",
          `${label}: Feedback goes to ${feedback.href}`,
        )
        check(feedback.target === "_blank" && feedback.visible, `${label}: Feedback not visible in a new tab`)
        check(links.at(-1).name === "Send feedback", `${label}: Feedback is not last`)
      }
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )
      check(overflow <= 0, `${label}: page scrolls sideways by ${overflow}px`)
      return { links, overflow }
    })
  }
}
