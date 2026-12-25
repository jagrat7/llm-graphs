import { BROKEN_AFTER } from "#/packages/contracts"

/** What went wrong, with the cause: Node's fetch says only "fetch failed" by itself. */
export function messageOf(error: unknown): string {
  if (!(error instanceof Error)) return String(error)
  return error.cause instanceof Error ? `${error.message} (${error.cause.message})` : error.message
}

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
    failed(step: string, error: unknown) {
      const known = of(step)
      known.failed++
      known.reason = messageOf(error)
    },
    broken() {
      return [...steps].flatMap(([step, { worked, failed, reason }]) =>
        worked === 0 && failed >= BROKEN_AFTER ? [`${step} failed ${failed} times: ${reason}`] : [],
      )
    },
  }
}

/** Runs at most `limit` tasks at once; `done` waits for every task started so far. */
export function limited(limit: number) {
  let active = 0
  const waiting: Array<() => void> = []
  const started: Array<Promise<void>> = []
  return {
    run(task: () => Promise<void>) {
      started.push(
        (async () => {
          // A finishing task hands its slot straight to the next waiting one.
          if (active < limit) active++
          else await new Promise<void>((resolve) => waiting.push(resolve))
          try {
            await task()
          } finally {
            const next = waiting.shift()
            if (next) next()
            else active--
          }
        })(),
      )
    },
    done: () => Promise.all(started),
  }
}
