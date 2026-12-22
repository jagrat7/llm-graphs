import { BROKEN_AFTER } from "#/packages/contracts"

export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

/** Counts how each site or service answered in one run, to tell one that is down from a bad post. */
export function stepTally() {
  const steps = new Map<string, { worked: number; failed: number; reason: string }>()
  const of = (step: string) => {
    const known = steps.get(step) ?? { worked: 0, failed: 0, reason: "" }
    steps.set(step, known)
    return known
  }
  return {
    worked(step: string) {
      of(step).worked++
    },
    failed(step: string, reason: string) {
      const known = of(step)
      known.failed++
      known.reason = reason
    },
    broken() {
      return [...steps].flatMap(([step, { worked, failed, reason }]) =>
        worked === 0 && failed >= BROKEN_AFTER ? [`${step} failed ${failed} times: ${reason}`] : [],
      )
    },
  }
}
