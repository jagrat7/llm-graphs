// @vitest-environment jsdom
import { fc, it } from "@fast-check/vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect } from "vitest"

import type { Model } from "#/ui/lib/model-view"

import { groupByVendor, ModelChecklist } from "#/ui/components/model-checklist"
import { metricRecord } from "#/ui/lib/metrics"
import { pinRank } from "#/ui/lib/model-view"

function makeModel(model: string, vendor: string | null, releaseDate: string | null): Model {
  return {
    ...metricRecord<number | null>(() => null),
    model,
    displayName: model,
    vendor,
    releaseDate,
    chartColor: "oklch(0.62 0.15 339)",
    logoUrl: null,
    mode: "unknown",
    level: "unknown",
    effort: "default",
    effortOrder: 0,
    sources: metricRecord<Model["sources"]["score"]>(() => null),
  }
}

const PINNED = ["anthropic", "openai", "xai", "zhipuai", "moonshotai", "google"]
const VENDORS = [...PINNED, "deepseek", "mistral", "meta", "qwen", "cohere", "amazon"]

const releaseDate = fc.option(
  fc.constantFrom("2025-01-01", "2025-06-15", "2026-01-01", "2026-02-01", "2026-06-01"),
)

/** Models from a mix of pinned labs, other vendors and none, each with a distinct id. */
const models = fc
  .array(fc.tuple(fc.option(fc.constantFrom(...VENDORS), { freq: 8 }), releaseDate), {
    maxLength: 30,
  })
  .map((rows) => rows.map(([vendor, date], index) => makeModel(`model-${index}`, vendor, date)))

describe("groupByVendor", () => {
  it.prop([models])("puts every model in its vendor's group exactly once", (list) => {
    const groups = groupByVendor(list)

    expect(groups.flatMap((group) => group.models.map((model) => model.model)).toSorted()).toEqual(
      list.map((model) => model.model).toSorted(),
    )
    expect(new Set(groups.map((group) => group.key)).size).toBe(groups.length)
    for (const group of groups) {
      expect(new Set(group.models.map((model) => model.vendor)).size).toBe(1)
    }
  })

  it.prop([models])(
    "pins the headline labs first in their order, then the busiest vendors, and vendorless models last",
    (list) => {
      const groups = groupByVendor(list)
      const other = groups.findIndex((group) => group.models[0].vendor == null)
      const vendored = groups.filter((group) => group.models[0].vendor != null)
      const pinned = vendored.filter((group) => PINNED.includes(group.key))
      const rest = vendored.slice(pinned.length)

      expect(other === -1 || other === groups.length - 1).toBe(true)
      if (other !== -1) expect(groups[other].label).toBe("Other")
      expect(vendored.slice(0, pinned.length)).toEqual(pinned)
      expect(pinned.map((group) => pinRank(group.key))).toEqual(
        pinned.map((group) => pinRank(group.key)).toSorted((left, right) => left - right),
      )
      for (const [index, group] of rest.slice(1).entries()) {
        expect(group.models.length).toBeLessThanOrEqual(rest[index].models.length)
      }
    },
  )

  it.prop([models])("lists each vendor's newest release first, undated models last", (list) => {
    for (const group of groupByVendor(list)) {
      const dates = group.models.map((model) => model.releaseDate)
      const dated = dates.filter((date) => date != null)

      expect(dates).toEqual([
        ...dated.toSorted().toReversed(),
        ...dates.filter((date) => date == null),
      ])
    }
  })
})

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
  afterEach(cleanup)

  it.prop(
    [
      models.chain((list) =>
        fc.tuple(fc.constant(list), fc.subarray(list.map((model) => model.model))),
      ),
    ],
    { numRuns: 30 },
  )(
    "opens on six providers and each one's three newest models, keeping every selected model in view",
    ([list, picked]) => {
      cleanup()
      const groups = groupByVendor(list)
      const selected = new Set(picked)
      const hasPick = (group: (typeof groups)[number]) =>
        group.models.some((model) => selected.has(model.model))
      const opening = groups.filter((group, index) => index < 6 || hasPick(group))
      const hidden = groups.length - opening.length

      render(<ModelChecklist groups={groups} selected={selected} onToggle={() => {}} />)

      expect(sectionNames()).toEqual(opening.map((group) => group.label))
      for (const group of opening) {
        expect(rowNames(group.label)).toEqual(
          group.models
            .filter((model, index) => index < 3 || selected.has(model.model))
            .map((model) => model.displayName),
        )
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

  it("keeps an unchecked row and its vendor in place until the list closes", () => {
    const groups = groupByVendor([
      ...PINNED.map((vendor) => makeModel(vendor, vendor, null)),
      makeModel("ds-1", "deepseek", "2026-04-01"),
      makeModel("ds-2", "deepseek", "2026-03-01"),
      makeModel("ds-3", "deepseek", "2026-02-01"),
      makeModel("ds-old", "deepseek", "2026-01-01"),
    ])
    const element = (selected: Array<string>) => (
      <ModelChecklist groups={groups} selected={new Set(selected)} onToggle={() => {}} />
    )
    const view = render(element(["ds-old"]))

    fireEvent.click(screen.getByRole("checkbox", { name: "ds-old" }))
    view.rerender(element([]))

    expect(screen.getByRole("checkbox", { name: "ds-old" })).toHaveProperty("ariaChecked", "false")
    expect(screen.getByRole("heading", { name: "DeepSeek" })).toBeTruthy()
  })
})
