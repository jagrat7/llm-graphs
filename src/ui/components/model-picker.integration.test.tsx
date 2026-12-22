// @vitest-environment jsdom
import { fc, it } from "@fast-check/vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, vi } from "vitest"

import type { Model } from "#/ui/lib/model-view"

import { ModelPicker } from "#/ui/components/model-picker"
import { metricRecord } from "#/ui/lib/metrics"

function makeModel(model: string): Model {
  return {
    ...metricRecord<number | null>(() => null),
    model,
    displayName: model[0].toUpperCase() + model.slice(1),
    vendor: model,
    releaseDate: null,
    chartColor: "oklch(0.62 0.15 339)",
    logoUrl: null,
    mode: "unknown",
    level: "unknown",
    effort: "default",
    effortOrder: 0,
    sources: metricRecord<Model["sources"]["score"]>(() => null),
  }
}

const models = [makeModel("alpha"), makeModel("beta"), makeModel("gamma")]

/** jsdom has no layout, so the width the picker asks about is set here. */
function setPhoneWidth(phone: boolean) {
  vi.stubGlobal("matchMedia", () => ({
    matches: phone,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

beforeEach(() => setPhoneWidth(false))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function renderPicker(selected: Array<string> = ["alpha", "beta"]) {
  const onHighlightChange = vi.fn()
  const onChange = vi.fn()
  const element = (ids: Array<string>) => (
    <ModelPicker
      models={models}
      selected={ids}
      onChange={onChange}
      onHighlightChange={onHighlightChange}
    />
  )
  const view = render(element(selected))

  return {
    onChange,
    onHighlightChange,
    rerender: (ids: Array<string>) => view.rerender(element(ids)),
    highlighted: () => onHighlightChange.mock.lastCall?.[0] ?? null,
  }
}

const pill = (name: string) =>
  screen.getByText(name).closest<HTMLElement>("[data-slot=model-picker-entry]")!

/** A pick's entry in the key, by model id. */
const entry = (id: string) => pill(makeModel(id).displayName)

describe("model picker highlight", () => {
  const ids = ["alpha", "beta", "gamma"]
  const action = fc.tuple(
    fc.constantFrom("enter", "leave", "focus", "blur", "blurToRemove", "tap", "deselect", "select"),
    fc.constantFrom(...ids),
  )

  it.prop([fc.array(action, { maxLength: 14 }), fc.boolean()], {
    numRuns: 40,
    examples: [
      [
        [
          ["focus", "beta"],
          ["blurToRemove", "beta"],
        ],
        false,
      ],
      [
        [
          ["tap", "beta"],
          ["tap", "gamma"],
          ["tap", "gamma"],
        ],
        true,
      ],
    ],
  })(
    "reports the hovered pill, else the focused one, else on a phone the tapped one, and forgets a pill once it is removed",
    (actions, phone) => {
      cleanup()
      setPhoneWidth(phone)
      const pickable = ids.map(makeModel)
      const onHighlightChange = vi.fn()
      const element = (picked: Array<string>) => (
        <ModelPicker
          models={pickable}
          selected={picked}
          onChange={() => {}}
          onHighlightChange={onHighlightChange}
        />
      )
      const view = render(element(ids))
      let selected = [...ids]
      let hovered: string | null = null
      let focused: string | null = null
      let held: string | null = null
      const toggle = (id: string) =>
        screen.getByRole("button", { name: `Highlight ${makeModel(id).displayName}` })

      for (const [kind, id] of actions) {
        const shown = selected.includes(id)

        if (kind === "select" && !shown) {
          selected = [...selected, id]
          view.rerender(element(selected))
        } else if (kind === "deselect" && shown) {
          selected = selected.filter((candidate) => candidate !== id)
          view.rerender(element(selected))
          if (hovered === id) hovered = null
          if (focused === id) focused = null
          if (held === id) held = null
        } else if (kind === "tap" && shown) {
          // A tap also reports the finger arriving and leaving, and may leave focus behind.
          fireEvent.pointerEnter(entry(id), { pointerType: "touch" })
          fireEvent.pointerLeave(entry(id), { pointerType: "touch" })
          if (hovered === id) hovered = null
          fireEvent.focus(toggle(id))
          fireEvent.click(toggle(id))
          held = held === id ? null : id
        } else if (kind === "enter" && shown) {
          fireEvent.pointerEnter(entry(id))
          hovered = id
        } else if (kind === "leave" && shown) {
          fireEvent.pointerLeave(entry(id))
          if (hovered === id) hovered = null
        } else if (kind === "focus" && shown) {
          fireEvent.focus(entry(id))
          focused = id
        } else if (kind === "blur" && shown) {
          fireEvent.blur(entry(id))
          if (focused === id) focused = null
        } else if (kind === "blurToRemove" && shown) {
          // Focus moving onto the pill's own remove button stays on the pill.
          fireEvent.blur(entry(id), { relatedTarget: entry(id).querySelector("button") })
        }

        expect(onHighlightChange.mock.lastCall?.[0] ?? null).toBe(
          hovered ?? focused ?? (phone ? held : null),
        )
        expect(selected.filter((each) => toggle(each).ariaPressed === "true")).toEqual(
          selected.filter((each) => each === held),
        )
      }
    },
  )
})

/** Ids `model00`, `model01`, … that sort in the order they are picked. */
const picks = (count: number) =>
  Array.from({ length: count }, (_, index) => `model${String(index).padStart(2, "0")}`)

describe("model picker key", () => {
  it.prop([fc.nat({ max: 16 })], { numRuns: 12, examples: [[9], [10]] })(
    "shows up to nine picks in full, and gives the last cell to a count once they outgrow the key",
    (count) => {
      cleanup()
      render(
        <ModelPicker
          models={picks(count).map(makeModel)}
          selected={picks(count)}
          onChange={() => {}}
        />,
      )

      const entries = Array.from(
        document.querySelectorAll("[data-slot=model-picker-entry]"),
        (node) => node.getAttribute("title"),
      )
      const more = screen.queryByRole("button", { name: /more selected models/ })

      if (count <= 9) {
        expect(entries).toEqual(picks(count).map((id) => makeModel(id).displayName))
        expect(more).toBeNull()
      } else {
        expect(entries).toEqual(picks(8).map((id) => makeModel(id).displayName))
        expect(more?.getAttribute("aria-label")).toBe(`Show ${count - 8} more selected models`)
      }
    },
  )
})

describe("model picker search", () => {
  it.prop([fc.subarray(["alpha", "beta", "gamma"])], { numRuns: 6 })(
    "labels each suggestion with what choosing it does",
    async (picked) => {
      cleanup()
      renderPicker(picked)
      const input = screen.getByRole("combobox")

      await act(async () => input.focus())
      await act(async () => {
        fireEvent.keyDown(input, { key: "ArrowDown" })
      })

      for (const model of models) {
        expect(
          screen.getByRole("option", { name: new RegExp(model.displayName) }).textContent,
        ).toContain(picked.includes(model.model) ? "Remove" : "Add")
      }
    },
  )
})

async function openChecklist() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /^Models/ }))
  })
}

describe("model picker checklist", () => {
  const pickIds = ["alpha", "beta", "gamma", "retired", "gone"]

  it.prop(
    [
      fc.shuffledSubarray(pickIds),
      fc.constantFrom("pill", "checkbox", "clear", "escape"),
      fc.constantFrom("alpha", "beta", "gamma"),
    ],
    { numRuns: 12 },
  )(
    "changes only the model a pill or row is for, keeping the order and the picks this benchmark lacks",
    async (picked, control, target) => {
      cleanup()
      const { onChange } = renderPicker(picked)
      const input = screen.getByRole("combobox")
      const name = makeModel(target).displayName
      const has = picked.includes(target)

      if (control === "escape") {
        await act(async () => input.focus())
        await act(async () => {
          fireEvent.keyDown(input, { key: "Escape" })
        })

        expect(onChange).not.toHaveBeenCalled()
        return
      }

      if (control === "clear") {
        await openChecklist()
        await act(async () => {
          fireEvent.click(screen.getByRole("button", { name: "Clear" }))
        })

        if (picked.length === 0) expect(onChange).not.toHaveBeenCalled()
        else expect(onChange).toHaveBeenCalledExactlyOnceWith([])
        return
      }

      if (control === "pill" && has) {
        await act(async () => {
          fireEvent.click(screen.getByRole("button", { name: `Remove ${name}` }))
        })
        // Regression: b74c11f, removing a model focused the search, opening a phone's keyboard.
        expect(document.activeElement).not.toBe(input)
      } else {
        await openChecklist()
        await act(async () => {
          fireEvent.click(screen.getByRole("checkbox", { name }))
        })
      }

      expect(onChange).toHaveBeenCalledExactlyOnceWith(
        has ? picked.filter((id) => id !== target) : [...picked, target],
      )
    },
  )
})
