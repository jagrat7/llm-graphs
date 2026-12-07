import { fc } from "@fast-check/vitest"

import type { ProviderName, ProvidersInfo } from "#/server/api"
import type { GraphSearch } from "#/ui/lib/graph-state"

import { type Metric, METRICS, metricProviders } from "#/ui/lib/metrics"

export function providerNames(info: ProvidersInfo) {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the record's keys are provider names
  return Object.keys(info.displayNames) as Array<ProviderName>
}

/**
 * A chart's search as a link might carry it: two or three distinct metrics, each axis with no
 * source, one of its metric's sources, another metric's source, or text that names none.
 */
export function graphSearchArbitrary(info: ProvidersInfo): fc.Arbitrary<GraphSearch> {
  const everySource = providerNames(info)
  const sourceFor = (metric: Metric | undefined) =>
    metric == null
      ? fc.constant(undefined)
      : fc.option(
          fc.oneof(
            { arbitrary: fc.constantFrom(...metricProviders(metric, info)), weight: 4 },
            { arbitrary: fc.constantFrom(...everySource), weight: 1 },
            { arbitrary: fc.string(), weight: 1 },
          ),
          { nil: undefined, freq: 3 },
        )

  return fc
    .uniqueArray(fc.constantFrom(...METRICS), { minLength: 2, maxLength: 3 })
    .chain(([x, y, z]) =>
      fc.tuple(sourceFor(x), sourceFor(y), sourceFor(z)).map(([xSource, ySource, zSource]) => {
        const search: GraphSearch = { x, y }
        if (z != null) search.z = z
        if (xSource != null) search.xSource = xSource
        if (ySource != null) search.ySource = ySource
        if (zSource != null) search.zSource = zSource
        return search
      }),
    )
}
