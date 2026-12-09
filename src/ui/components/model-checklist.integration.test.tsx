// @vitest-environment jsdom
import { fc, it } from "@fast-check/vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect } from "vitest"

import { groupByVendor, ModelChecklist } from "#/ui/components/model-checklist"
import { models } from "#/ui/components/model-checklist.arbitraries"

afterEach(cleanup)

const sectionNames = () =>
  Array.from(
    document.querySelectorAll("section h3 .truncate"),
    (heading) => heading.textContent ?? "",
  )

const rowNames = (section: string) =>
  Array.from(
    [...document.querySelectorAll("section")]
      .find((node) => node.querySelector("h3 .truncate")?.textContent === section)!
      .querySelectorAll("li"),
    (row) => row.textContent,
  )

describe("model checklist", () => {
  it.prop(
    [
      models.chain((list) =>
        fc.tuple(fc.constant(list), fc.subarray(list.map((model) => model.model))),
      ),
      fc.array(fc.nat(), { maxLength: 4 }),
    ],
    { numRuns: 30 },
  )(
    "opens on six providers and each one's three newest models, keeping every selected or toggled model in view until it closes",
    async ([list, picked], toggles) => {
      cleanup()
      const groups = groupByVendor(list)
      let selected = new Set(picked)
      // What was on the chart when the list opened, plus every row toggled since.
      const kept = new Set(picked)
      const element = () => (
        <ModelChecklist
          groups={groups}
          selected={selected}
          onToggle={(model) => {
            selected = new Set(selected)
            if (!selected.delete(model)) selected.add(model)
          }}
        />
      )
      const view = render(element())

      for (const pick of toggles) {
        const boxes = screen.queryAllByRole("checkbox")
        if (boxes.length === 0) break

        const box = boxes[pick % boxes.length]
        kept.add(box.closest("li")!.textContent)
        await act(async () => fireEvent.click(box))
        view.rerender(element())
      }

      const keeps = (group: (typeof groups)[number]) =>
        group.models.some((model) => kept.has(model.model))
      const opening = groups.filter((group, index) => index < 6 || keeps(group))
      const hidden = groups.length - opening.length

      expect(sectionNames()).toEqual(opening.map((group) => group.label))
      for (const group of opening) {
        expect(rowNames(group.label)).toEqual(
          group.models
            .filter((model, index) => index < 3 || kept.has(model.model))
            .map((model) => model.displayName),
        )
      }
      for (const box of screen.queryAllByRole("checkbox")) {
        const model = box.closest("li")!.textContent
        expect(box.getAttribute("aria-checked"), model).toBe(String(selected.has(model)))
      }

      if (hidden === 0) {
        expect(screen.queryByRole("button", { name: /more provider/ })).toBeNull()
        return
      }

      fireEvent.click(
        screen.getByRole("button", {
          name: `${hidden} more ${hidden === 1 ? "provider" : "providers"}`,
        }),
      )
      expect(sectionNames()).toEqual(groups.map((group) => group.label))
      expect(screen.getByRole("button", { name: "Fewer providers" })).toHaveProperty(
        "ariaExpanded",
        "true",
      )
    },
  )
})
