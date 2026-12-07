import { it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import { groupByVendor } from "#/ui/components/model-checklist"
import { models, PINNED } from "#/ui/components/model-checklist.arbitraries"
import { pinRank } from "#/ui/lib/model-view"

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
