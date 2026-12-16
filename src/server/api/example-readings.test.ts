import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"
import { ProvidersService, type ProviderName } from "../services/providers"
import { editionId } from "../services/providers/editions"
import { bestReadings } from "./example-readings"

const family = fc.constantFrom(...ProvidersService.names)
// An edition's rows live under its own id beside the family's, which then holds the archive.
const board = fc.oneof(
  family,
  fc
    .tuple(family, fc.constantFrom("1.5.3", "4.2"))
    .map(([name, version]) => editionId(name, "1.0", version)),
)
const row = fc.record({
  entryId: fc.constantFrom("a", "b", "c"),
  score: fc.option(fc.double({ min: 0, max: 100, noNaN: true })),
  refused: fc.boolean(),
})

// Regression: #216, the Automation examples showed no score once AutomationBench served 1.5.3.
it.prop([fc.dictionary(board, fc.array(row, { maxLength: 4 })), fc.subarray(["a", "b", "c"])])(
  "keeps each covered model's best score on every board the snapshot holds, editions too",
  (boards, covered) => {
    const variants = Object.fromEntries(
      Object.entries(boards).map(([source, rows]) => [
        source,
        rows.map(({ entryId, score, refused }) => ({
          entryId,
          mode: "off" as const,
          level: "default",
          effortOrder: 0,
          metrics: { score },
          ...(refused ? { refused: true as const } : {}),
        })),
      ]),
    )
    const best = bestReadings(variants, new Set(covered))

    for (const source of Object.keys(boards).filter((key): key is ProviderName => key in boards))
      for (const id of ["a", "b", "c"]) {
        const rows = boards[source] ?? []
        const scores = rows.flatMap((each) =>
          each.entryId === id && !each.refused && each.score != null && covered.includes(id)
            ? [each.score]
            : [],
        )
        const reading = best.get(id)?.[source]?.score
        expect(reading).toBe(scores.length ? Math.max(...scores) : undefined)
      }
  },
)
