/**
 * The footer's Feedback dialog, which a phone opens from its menu, sends a message to Watchtower as a `feedback` event without
 * leaving the page. Start the server with a made-up `VITE_WATCHTOWER_WEBSITE_ID` so the real
 * tracker loads; the journey answers its `/api/send` calls itself, so nothing reaches
 * Watchtower. `BLOCKED=1` blocks the tracker, as an ad blocker would, and checks the dialog
 * offers only a GitHub issue. Crops of the footer and dialog go to SHOTS, named after TAG.
 */
const SHOTS = process.env.SHOTS
const TAG = process.env.TAG ?? (process.env.BLOCKED === "1" ? "blocked" : "after")
const BLOCKED = process.env.BLOCKED === "1"
const WATCHTOWER = "https://watchtower.jr7.dev"
const NEW_ISSUE_URL = "https://github.com/jagrat7/llm-graphs/issues/new"
const MESSAGE = `The cost axis should say whether it is per task or per million tokens. ${"More detail. ".repeat(30)}`.trim()

export default async function footerFeedback({ page, context, step, check }) {
  const sent = []
  await context.route(`${WATCHTOWER}/script.js`, (route) => (BLOCKED ? route.abort() : route.continue()))
  await context.route(`${WATCHTOWER}/api/send`, async (route) => {
    sent.push(JSON.parse(route.request().postData() ?? "{}"))
    await route.fulfill({ status: 200, contentType: "application/json", body: "{}" })
  })

  const footer = page.locator("footer.mt-auto")
  const dialog = page.getByRole("dialog", { name: "Feedback" })
  const shot = (locator, name) => SHOTS && locator.screenshot({ path: `${SHOTS}/${TAG}-${name}.png` })
  const load = async (size) => {
    await page.setViewportSize(size)
    await page.goto("/")
    await page.locator('[data-chart-frame="loaded"]').waitFor({ timeout: 60_000 })
    if (!BLOCKED) await page.waitForFunction(() => Boolean(window.umami), null, { timeout: 15_000 })
    await footer.scrollIntoViewIfNeeded()
  }
  /** A phone's footer has no room for Feedback, so there it opens from the menu. */
  const openDialog = async ({ phone = false } = {}) => {
    if (phone) await page.getByRole("button", { name: "Graphs menu" }).click()
    const from = phone ? page.getByRole("dialog", { name: "Menu" }) : footer
    await from.getByRole("button", { name: "Feedback" }).click()
    await dialog.waitFor()
    await page.waitForTimeout(300)
  }

  await step("open feedback on desktop", async () => {
    await load({ width: 1440, height: 900 })
    await shot(footer, "footer-desktop")
    await openDialog()
    await shot(dialog, "dialog-desktop")
    const issue = await dialog.getByRole("link", { name: "Open an issue" }).getAttribute("href")
    check(issue === NEW_ISSUE_URL, `issue link goes to ${issue}`)
    const textbox = await dialog.getByRole("textbox", { name: "Feedback" }).count()
    check(textbox === (BLOCKED ? 0 : 1), `${textbox} feedback boxes with the tracker ${BLOCKED ? "blocked" : "loaded"}`)
    return { issue, textbox }
  })

  if (BLOCKED) return

  await step("type a long message", async () => {
    const send = dialog.getByRole("button", { name: "Send" })
    check(await send.isDisabled(), "Send is enabled with an empty box")
    await dialog.getByRole("textbox", { name: "Feedback" }).fill(MESSAGE)
    const counter = await dialog.getByText(`${MESSAGE.length}/500`).count()
    check(counter === 1, `no ${MESSAGE.length}/500 counter`)
    await shot(dialog, "dialog-typed")
    return { length: MESSAGE.length, counter }
  })

  await step("send it", async () => {
    const before = page.url()
    await dialog.getByRole("button", { name: "Send" }).click()
    await dialog.getByRole("status").waitFor()
    await shot(dialog, "dialog-sent")
    const events = sent.filter((body) => body.type === "event" && body.payload?.name === "feedback")
    check(events.length === 1, `${events.length} feedback events reached /api/send`)
    check(events[0].payload.data?.message === MESSAGE, `sent ${JSON.stringify(events[0]?.payload.data)}`)
    check(page.url() === before, `left the page for ${page.url()}`)
    return { event: events[0], status: await dialog.getByRole("status").textContent() }
  })

  await step("open feedback on a phone", async () => {
    await load({ width: 390, height: 844 })
    await shot(footer, "footer-phone")
    await openDialog({ phone: true })
    await shot(page, "dialog-phone")
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    check(overflow <= 0, `page scrolls sideways by ${overflow}px`)
    return { overflow }
  })
}
