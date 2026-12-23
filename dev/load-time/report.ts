import type { Load, SiteRequest } from "./visit"

import { requestName } from "./request-name"

export type Rule = { limitMs: number; loads: number; slowLoadsToFail: number }

const REQUESTS_NAMED = 3

const problemsIn = (load: Load) => load.requests.filter((request) => request.problem)

const duration = (load: Load) => (problemsIn(load).length > 0 ? Infinity : load.ms)

const seconds = (ms: number) => (ms === Infinity ? "failed" : `${(ms / 1000).toFixed(2)} s`)

function timesByPage(loads: Load[], { limitMs, slowLoadsToFail }: Rule) {
  return [...new Set(loads.map((load) => load.name))].map((name) => {
    const slowestFirst = loads
      .filter((load) => load.name === name)
      .toSorted((a, b) => duration(b) - duration(a) || b.ms - a.ms)
    const slowLoads = slowestFirst.filter((load) => duration(load) > limitMs).length
    return { name, slowestFirst, slowLoads, slow: slowLoads >= slowLoadsToFail }
  })
}

export const anySlow = (loads: Load[], rule: Rule) =>
  timesByPage(loads, rule).some((page) => page.slow)

function listed(requests: SiteRequest[]) {
  const named = requests
    .slice(0, REQUESTS_NAMED)
    .map(({ path, ms, problem }) => `${requestName(path)} ${problem ?? `took ${seconds(ms)}`}`)
  const more = requests.length - named.length
  return [...named, ...(more > 0 ? [`and ${more} more`] : [])].join("; ")
}

function explanation(load: Load, limitMs: number) {
  const problems = problemsIn(load)
  if (problems.length > 0) return listed(problems)

  const longest = load.requests.toSorted((a, b) => b.ms - a.ms)
  const slow = longest.filter((request) => request.ms > limitMs)
  if (slow.length > 0) return listed(slow)
  if (longest.length === 0) return "the page made no requests"
  return `no single request was over the limit; the longest: ${listed(longest.slice(0, 1))}`
}

/** Says in Markdown which pages were slow and what held them up, then every page's times. */
export function report(loads: Load[], rule: Rule) {
  const limit = seconds(rule.limitMs)
  const pages = timesByPage(loads, rule)
  const findings = pages
    .filter((page) => page.slow)
    .map(({ name, slowestFirst, slowLoads }) => {
      const [worst] = slowestFirst
      const outcome =
        duration(worst) === Infinity ? "didn't load" : `took ${seconds(worst.ms)} to load`
      return `- **${name} ${outcome}**, and was over the limit in ${slowLoads} of ${slowestFirst.length} loads. In the slowest, ${explanation(worst, rule.limitMs)}.`
    })

  const rows = pages.map(({ name, slowestFirst }) => {
    const times = slowestFirst.map(duration)
    return `| ${name} | ${seconds(times[Math.floor(times.length / 2)])} | ${seconds(times[0])} |`
  })

  return [
    "## Load times of the production build",
    "",
    ...(findings.length === 0
      ? [`Every page loaded within the limit of ${limit}.`]
      : [`Over the limit of ${limit}:`, "", ...findings]),
    "",
    "| Page | Middle load | Slowest load |",
    "| --- | --- | --- |",
    ...rows,
    "",
  ].join("\n")
}
