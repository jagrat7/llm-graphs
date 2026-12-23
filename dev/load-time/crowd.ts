import { GIVE_UP_MS } from "./visit"

/**
 * Keeps `size` readers opening `page` and then fetching its `data`, each again as soon as it has
 * them, until they leave.
 */
export async function gatherCrowd(page: string, data: string[], size: number) {
  const left = new AbortController()
  // A page that fails is for the timed visit to report; the crowd only has to keep asking.
  const get = (url: string) =>
    fetch(url, { signal: AbortSignal.timeout(GIVE_UP_MS) }).then(
      (response) => response.arrayBuffer().catch(() => null),
      () => null,
    )
  const open = async () => {
    await get(page)
    await Promise.all(data.map(get))
  }
  const firstOpens = Array.from({ length: size }, open)
  const everyone = firstOpens.map(async (first) => {
    await first
    while (!left.signal.aborted) await open()
  })
  await Promise.race(firstOpens)
  return {
    async leave() {
      left.abort()
      await Promise.all(everyone)
    },
  }
}
