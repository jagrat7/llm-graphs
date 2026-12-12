import { HarborProvider } from "../harbor/harbor"

export class TerminalBenchProvider extends HarborProvider {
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
