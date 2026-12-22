/**
 * A phone opens on a sparser chart: fewer models, one per lab, with log-capable axes on log. The
 * Log scale setting shows that default, saves a reader's change to it in the `settings` cookie,
 * and Reset hands it back to the device. A desktop keeps its own defaults throughout.
 * `BEFORE=1` only takes the pictures, for a revision without phone defaults.
 */
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"

export default async function phoneDefaults({ page, context, step, check, cookies }) {
  const before = process.env.BEFORE === "1"
  const loaded = () => page.locator('[data-chart-frame="loaded"]').waitFor({ timeout: 120_000 })
  const logCost = page.getByRole("button", { name: "Log scale for Task cost" })
  const pressed = async (button) => (await button.getAttribute("aria-pressed")) === "true"
  const dialog = page.getByRole("dialog", { name: "Settings" })
  const logSwitch = dialog.getByRole("switch", { name: "Log scale" })
  const openPhoneSettings = async () => {
    await page.getByRole("button", { name: "Graphs menu" }).click()
    await page.getByRole("dialog", { name: "Menu" }).getByRole("button", { name: "Settings" }).click()
  }
  /** A phone's log switches are in its Axes sheet. */
  const phoneLogCost = async () => {
    const sheet = page.getByRole("dialog", { name: "Axes" })
    await page.getByRole("button", { name: "Axes", exact: true }).click()
    const on = await pressed(sheet.getByRole("button", { name: "Log scale for Task cost" }))
    await sheet.getByRole("button", { name: "Close" }).click()
    await sheet.waitFor({ state: "hidden" })
    return on
  }
  const modelCount = async () =>
    Number(
      (await page.getByRole("button", { name: /^Models, \d+ selected/ }).first().getAttribute("aria-label")).match(
        /\d+/,
      )[0],
    )
  const marks = () =>
    page.locator('[data-chart-frame="loaded"] .ts-chart__marks circle, [data-chart-frame="loaded"] rect[class*=chart-logo]').count()
  const cdp = await context.newCDPSession(page)
  const hydrationErrors = []
  page.on("console", (message) => {
    if (/hydrat/i.test(message.text())) hydrationErrors.push(message.text())
  })

  await cdp.send("Emulation.setUserAgentOverride", { userAgent: IPHONE })
  await page.setViewportSize({ width: 390, height: 844 })

  const phone = await step("phone opens", async () => {
    await page.goto("/")
    await loaded()
    await page.waitForTimeout(1500)
    return { models: await modelCount(), logCost: await phoneLogCost(), marks: await marks() }
  })
  if (before) return
  check(phone.models === 4, `a phone opens on 4 models, got ${phone.models}`)
  check(phone.logCost, "a phone opens Task cost on log")
  check(new URL(page.url()).searchParams.get("log") === null, "the default writes nothing into the link")

  const shown = await step("settings shows log on", async () => {
    await openPhoneSettings()
    await dialog.waitFor()
    await page.waitForTimeout(400)
    return { checked: await logSwitch.isChecked(), settings: (await cookies()).settings }
  })
  check(shown.checked, "the Log scale switch shows the phone's default")
  check(shown.settings === null, "the default needs no settings cookie")

  const off = await step("turn log off on the phone", async () => {
    await logSwitch.click()
    await page.waitForTimeout(300)
    await page.getByRole("button", { name: "Done" }).click()
    await dialog.waitFor({ state: "hidden" })
    return { settings: (await cookies()).settings, logCost: await phoneLogCost() }
  })
  check(JSON.stringify(off.settings) === JSON.stringify({ logScale: false }), `cookie holds logScale: false, got ${JSON.stringify(off.settings)}`)
  check(!off.logCost, "Task cost goes linear")

  const kept = await step("reload keeps log off", async () => {
    await page.reload()
    await loaded()
    return { logCost: await phoneLogCost(), settings: (await cookies()).settings }
  })
  check(!kept.logCost, "the cookie keeps Task cost linear after a reload")

  const reset = await step("reset hands log back to the phone", async () => {
    await openPhoneSettings()
    await dialog.waitFor()
    await page.getByRole("button", { name: "Reset to defaults" }).click()
    await page.waitForTimeout(300)
    const checked = await logSwitch.isChecked()
    await page.getByRole("button", { name: "Done" }).click()
    await dialog.waitFor({ state: "hidden" })
    return { checked, settings: (await cookies()).settings, logCost: await phoneLogCost() }
  })
  check(reset.settings === null, "reset deletes the settings cookie")
  check(reset.checked && reset.logCost, "after reset the phone is back on log")

  await context.clearCookies()
  await cdp.send("Emulation.setUserAgentOverride", { userAgent: "" })
  await page.setViewportSize({ width: 1440, height: 900 })

  const desktop = await step("desktop keeps its defaults", async () => {
    await page.goto("/")
    await loaded()
    await page.waitForTimeout(1500)
    const result = { models: await modelCount(), logCost: await pressed(logCost) }
    await page.getByRole("button", { name: "Settings" }).click()
    await dialog.waitFor()
    await page.waitForTimeout(400)
    return { ...result, switchChecked: await logSwitch.isChecked() }
  })
  check(desktop.models === 9, `a desktop opens on 9 models, got ${desktop.models}`)
  check(!desktop.logCost && !desktop.switchChecked, "a desktop stays linear")

  const desktopOn = await step("desktop turns log on", async () => {
    await logSwitch.click()
    await page.waitForTimeout(300)
    return { settings: (await cookies()).settings }
  })
  check(JSON.stringify(desktopOn.settings) === JSON.stringify({ logScale: true }), `desktop cookie holds logScale: true, got ${JSON.stringify(desktopOn.settings)}`)
  check(hydrationErrors.length === 0, `no hydration errors, got ${hydrationErrors.join(" | ")}`)
}
