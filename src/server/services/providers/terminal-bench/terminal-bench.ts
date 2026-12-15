import { HarborProvider, type HarborPayload } from "../harbor/harbor"
import { fetchOk } from "../utils"
import { refreshServed, selectEdition } from "../editions"
import { z } from "zod"

const publishedBoard = z.object({
  package: z.literal("terminal-bench/terminal-bench"),
  name: z.string(),
  title: z.string(),
  dataset_version_ids: z.tuple([z.uuid()]),
})

/** Read the official page's serialized board, then independently validate the Harbor response. */
function discover(html: string) {
  const chunks = [...html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)]
  const flight = chunks.map((match) => z.string().parse(JSON.parse(match[1]))).join("")
  for (const line of flight.split("\n")) {
    const json = /^[\da-f]+:(\{"leaderboard":.*)$/.exec(line)?.[1]
    if (!json) continue
    const { leaderboard } = z.object({ leaderboard: publishedBoard }).parse(JSON.parse(json))
    const version = /^Terminal-Bench (\d+\.\d+)$/.exec(leaderboard.title)?.[1]
    if (
      !version ||
      leaderboard.name !== version.replace(".", "-") + "-0" ||
      !html.includes("TERMINAL-BENCH " + version + "<")
    )
      continue
    return { version, dataset: leaderboard.dataset_version_ids[0] }
  }
  throw new Error("No verified Terminal-Bench edition")
}

export class TerminalBenchProvider extends HarborProvider {
  readonly tracksEditions = true
  override async fetchPayload(previous?: HarborPayload) {
    const initial = { version: "4.1", dataset: this.leaderboard.dataset }
    const current = previous?.editions?.current ?? initial
    const read = (edition: typeof current) =>
      new HarborProvider({
        ...this.leaderboard,
        release: edition.version.replace(".", "-") + "-0",
        dataset: edition.dataset ?? initial.dataset,
      }).fetchPayload()
    const published = await fetchOk(this.displayName, this.href, { timeoutMs: 20_000 })
      .then(async (response) => discover(await response.text()))
      .catch(() => current)
    const discovered = async () => {
      const latest = await read(published)
      const incumbent =
        published.version !== current.version
          ? await read(current).catch(() => previous)
          : undefined
      return selectEdition(this, initial, previous, published, latest, incumbent)
    }
    return refreshServed(this, previous, discovered, () => read(current))
  }

  constructor() {
    super({
      name: "terminalBench",
      displayName: "Terminal-Bench 4.1",
      href: "https://www.tbench.ai/",
      abbreviation: "TB",
      publisher: "Terminal-Bench team",
      category: "coding",
      summary: "Hard tasks an agent completes in a real terminal, with the cost and time of each.",
      package: "terminal-bench/terminal-bench",
      release: "4-1-0",
      dataset: "753d0cbf-a35c-4f27-8f78-c25a843f1c69",
      trialField: "n_trials",
      duration: true,
      // Grok 4.7: owner reports costs for 324/330 trials despite both n_trials fields being 330.
      // Keep unavailable until the owner supplies evidence of complete cost coverage.
      incompleteCostRuns: ["9abda9c8-a980-4850-99d8-3acec5001beb"],
    })
  }
}
