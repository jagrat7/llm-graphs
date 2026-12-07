// @vitest-environment jsdom
import { fc, it } from "@fast-check/vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect } from "vitest"

import { VariantBar, Variants } from "#/ui/dev/variants"

function reset() {
  cleanup()
  window.localStorage.clear()
  window.history.replaceState(null, "", "/")
}

afterEach(reset)

const KEYS = ["legend", "chips", "grid", "list"] as const

/** A subset of the set's keys, in any order. */
const someKeys = fc.shuffledSubarray([...KEYS])

function renderSet() {
  return render(
    <>
      <Variants
        id="picker"
        variants={Object.fromEntries(KEYS.map((name) => [name, <p key={name} data-demo={name} />]))}
      />
      <VariantBar />
    </>,
  )
}

const shownVariants = () =>
  Array.from(document.querySelectorAll("[data-demo]"), (node) => node.getAttribute("data-demo"))

/** The set's keys a selection names, in the set's own order. */
const inOrder = (picked: ReadonlyArray<string>) => KEYS.filter((name) => picked.includes(name))

describe("Variants", () => {
  it.prop([fc.option(someKeys), fc.option(fc.oneof(someKeys, fc.constant("none" as const)))], {
    numRuns: 25,
  })(
    "opens on the link's choice, else the stored one, else the first variant, without touching storage",
    (stored, linked) => {
      reset()
      const storage = stored == null ? null : JSON.stringify({ picker: stored, other: ["a"] })
      if (storage != null) window.localStorage.setItem("dev-variants", storage)
      if (linked != null) {
        const value = linked === "none" ? "none" : linked.join(",")
        window.history.replaceState(null, "", `/?variant=picker:${value}`)
      }

      renderSet()

      const expected = linked === "none" ? [] : inOrder(linked ?? stored ?? [KEYS[0]])
      expect(shownVariants()).toEqual(expected)
      expect(window.localStorage.getItem("dev-variants")).toBe(storage)
    },
  )

  it.prop([fc.array(fc.constantFrom(...KEYS), { maxLength: 8 })], { numRuns: 25 })(
    "shows or hides one variant per press on the bar, and remembers the choice",
    async (presses) => {
      reset()
      const view = renderSet()
      let shown: ReadonlyArray<string> = [KEYS[0]]

      for (const name of presses) {
        await act(async () => fireEvent.click(screen.getByRole("button", { name })))
        shown = shown.includes(name)
          ? shown.filter((candidate) => candidate !== name)
          : [...shown, name]
        expect(shownVariants()).toEqual(inOrder(shown))
      }

      view.unmount()
      renderSet()
      expect(shownVariants()).toEqual(inOrder(shown))
    },
  )
})
