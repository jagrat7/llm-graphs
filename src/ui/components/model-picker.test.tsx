// @vitest-environment jsdom
import { fc, it } from "@fast-check/vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, vi } from "vitest"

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
    fc.constantFrom("enter", "leave", "focus", "blur", "blurToRemove", "deselect", "select"),
    fc.constantFrom(...ids),
  )

  it.prop([fc.array(action, { maxLength: 14 })], {
    numRuns: 30,
    examples: [
      [
        [
          ["focus", "beta"],
          ["blurToRemove", "beta"],
        ],
      ],
    ],
  })(
    "reports the hovered pill, else the focused one, and forgets a pill once it is removed",
    (actions) => {
      cleanup()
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

        expect(onHighlightChange.mock.lastCall?.[0] ?? null).toBe(hovered ?? focused)
      }
    },
  )

  it("highlights the model under keyboard navigation in the list", async () => {
    const { highlighted } = renderPicker()
    const input = screen.getByRole("combobox")
    const activeModel = () => {
      const id = input.getAttribute("aria-activedescendant")

      return id == null
        ? null
        : document
            .getElementById(id)
            ?.querySelector("[data-slot=model-picker-option-name]")
            ?.textContent?.toLowerCase()
    }
    const press = (key: string) =>
      act(async () => {
        fireEvent.keyDown(input, { key })
      })

    await act(async () => input.focus())
    await press("ArrowDown")
    await press("ArrowDown")
    const first = highlighted()

    expect(first).not.toBeNull()
    expect(first).toBe(activeModel())

    await press("ArrowDown")

    expect(highlighted()).not.toBe(first)
    expect(highlighted()).toBe(activeModel())

    await press("Escape")
    expect(highlighted()).toBeNull()
  })

  it("clears an overflow pill's highlight when its list closes", async () => {
    const many = Array.from({ length: 13 }, (_, index) => `model${String(index).padStart(2, "0")}`)
    const onHighlightChange = vi.fn()
    const latest = () => onHighlightChange.mock.lastCall?.[0] ?? null

    render(
      <ModelPicker
        models={many.map(makeModel)}
        selected={many}
        onChange={() => {}}
        onHighlightChange={onHighlightChange}
      />,
    )

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /more selected models/ }))
    })
    const overflowPill = screen.getByText("Model12").closest("li")!

    fireEvent.pointerEnter(overflowPill)
    expect(latest()).toBe("model12")

    await act(async () => {
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" })
    })

    expect(overflowPill.isConnected).toBe(false)
    expect(latest()).toBeNull()
  })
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

  it("shows the search field immediately without taking focus", () => {
    renderPicker()

    expect(screen.getByRole("combobox")).not.toBeNull()
    expect(document.activeElement).not.toBe(screen.getByRole("combobox"))
  })

  it("stays expanded on Escape without clearing the selected models", async () => {
    const { onChange } = renderPicker()

    await act(async () => {
      screen.getByRole("combobox").focus()
    })
    await act(async () => {
      fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" })
    })

    expect(document.activeElement).toBe(screen.getByRole("combobox"))
    expect(onChange).not.toHaveBeenCalled()
    expect(pill("Alpha")).not.toBeNull()
  })

  it("keeps the search field and query after clicking outside or opening Models", async () => {
    renderPicker()
    render(<button>Outside</button>)

    const input = screen.getByRole("combobox")

    await act(async () => {
      input.focus()
      fireEvent.change(input, { target: { value: "alp" } })
    })
    await act(async () => {
      const outside = screen.getByRole("button", { name: "Outside" })
      outside.focus()
      fireEvent.click(outside)
      await new Promise(requestAnimationFrame)
    })

    expect(screen.getByRole("combobox")).toBe(input)
    expect(screen.getByDisplayValue("alp")).toBe(input)
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Outside" }))

    await openChecklist()

    expect(screen.getByRole("combobox")).toBe(input)
    expect(screen.getByDisplayValue("alp")).toBe(input)
    expect(screen.getByRole("checkbox", { name: "Alpha" })).not.toBeNull()
  })

  it("leaves focus off the search when a model is removed", async () => {
    const { onChange } = renderPicker()

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Remove Alpha/ }))
    })

    expect(onChange).toHaveBeenCalledWith(["beta"])
    expect(document.activeElement).not.toBe(screen.getByRole("combobox"))
  })

  it("focuses the visible search with the slash shortcut", async () => {
    render(<ModelPicker models={models} selected={[]} onChange={() => {}} shortcut />)

    await act(async () => {
      fireEvent.keyDown(document.body, { key: "/" })
    })

    expect(document.activeElement).toBe(screen.getByRole("combobox"))
  })
})

async function openChecklist() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /^Models/ }))
  })
}

describe("model picker checklist", () => {
  it("can clear a selection the current models do not include", async () => {
    const { onChange } = renderPicker(["retired"])
    await openChecklist()

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Clear" }))
    })

    expect(onChange).toHaveBeenLastCalledWith([])
  })

  const pickIds = ["alpha", "beta", "gamma", "retired", "gone"]

  it.prop(
    [
      fc.shuffledSubarray(pickIds),
      fc.constantFrom("pill", "checkbox"),
      fc.constantFrom("alpha", "beta", "gamma"),
    ],
    { numRuns: 10 },
  )(
    "changes only the model a pill or row is for, keeping the order and the picks this benchmark lacks",
    async (picked, control, target) => {
      cleanup()
      const { onChange } = renderPicker(picked)
      const name = makeModel(target).displayName
      const has = picked.includes(target)

      if (control === "pill" && has) {
        await act(async () => {
          fireEvent.click(screen.getByRole("button", { name: `Remove ${name}` }))
        })
      } else {
        await openChecklist()
        await act(async () => {
          fireEvent.click(screen.getByRole("checkbox", { name }))
        })
      }

      expect(onChange).toHaveBeenCalledOnce()
      expect(onChange).toHaveBeenLastCalledWith(
        has ? picked.filter((id) => id !== target) : [...picked, target],
      )
    },
  )

  it("emphasises a hovered row and lets go when the list closes", async () => {
    const { highlighted } = renderPicker()
    await openChecklist()
    const row = screen.getByRole("checkbox", { name: "Beta" }).closest("label")!

    fireEvent.pointerEnter(row)
    expect(highlighted()).toBe("beta")

    await act(async () => {
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" })
    })

    expect(row.isConnected).toBe(false)
    expect(highlighted()).toBeNull()
  })
})
