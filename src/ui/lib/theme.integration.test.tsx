// @vitest-environment jsdom
import { fc, it } from "@fast-check/vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect } from "vitest"

import type { Theme } from "#/ui/lib/theme"

import { THEME_STORAGE_KEY } from "#/packages/contracts"
import ThemeToggle from "#/ui/components/theme-toggle"
import { Switch } from "#/ui/components/ui/switch"
import { applyTheme, toggleTheme, useTheme } from "#/ui/lib/theme"

/** A system preference the test can change, in place of the browser's. */
class FakeMedia extends EventTarget {
  matches = false

  prefer(theme: Theme) {
    this.matches = theme === "dark"
    this.dispatchEvent(new Event("change"))
  }
}

let media = new FakeMedia()

function ThemeSwitch() {
  return (
    <Switch aria-label="Dark theme" checked={useTheme() === "dark"} onCheckedChange={toggleTheme} />
  )
}

const flip = (theme: Theme): Theme => (theme === "dark" ? "light" : "dark")

const actions = fc.array(
  fc.oneof(
    fc.constantFrom("button" as const, "switch" as const, "key" as const, "typed" as const),
    fc.record({ system: fc.constantFrom<Theme>("light", "dark") }),
  ),
  { maxLength: 12 },
)

function setUp() {
  media = new FakeMedia()
  Object.assign(window, { matchMedia: () => media })
  window.localStorage.removeItem(THEME_STORAGE_KEY)
  applyTheme("light")
}

beforeEach(setUp)
afterEach(cleanup)

describe("the theme", () => {
  it.prop([actions], { numRuns: 60 })(
    "is one state for the button, the switch and the key, and follows the system until chosen",
    (steps) => {
      setUp()
      render(
        <>
          <ThemeToggle />
          <ThemeSwitch />
          <input aria-label="Field" />
        </>,
      )
      let expected: Theme = "light"
      let chosen = false

      for (const step of steps) {
        if (typeof step === "object") {
          act(() => media.prefer(step.system))
          if (!chosen) expected = step.system
        } else if (step === "typed") {
          fireEvent.keyDown(screen.getByRole("textbox", { name: "Field" }), { key: "d" })
        } else {
          if (step === "button") fireEvent.click(screen.getByRole("button", { name: /^Switch to/ }))
          if (step === "switch") fireEvent.click(screen.getByRole("switch"))
          if (step === "key") fireEvent.keyDown(document.body, { key: "d" })
          expected = flip(expected)
          chosen = true
        }

        expect(document.documentElement.classList.contains(expected)).toBe(true)
        expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe(
          String(expected === "dark"),
        )
        expect(
          screen.getByRole("button", { name: `Switch to ${flip(expected)} theme` }),
        ).toBeTruthy()
        expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe(chosen ? expected : null)
      }
      cleanup()
    },
  )
})
