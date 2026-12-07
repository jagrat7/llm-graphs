/**
 * Finds the traces in a directory that hold a violation, copies each with a screenshot of the
 * state that broke the property into an output directory, and writes a Markdown report of what
 * broke and the actions that led there. Prints the report, saves it as `report.md` in the output
 * directory, and appends it to `$GITHUB_STEP_SUMMARY` in CI.
 *
 *   bun dev/bombadil/report.ts <trace-dir> <out-dir>
 */
import { execFileSync } from "node:child_process"
import { appendFileSync, copyFileSync, mkdirSync, readdirSync, writeFileSync } from "node:fs"
import { basename, join } from "node:path"

const [traceDir, outDir] = process.argv.slice(2)
if (!traceDir || !outDir) {
  console.error("usage: bun dev/bombadil/report.ts <trace-dir> <out-dir>")
  process.exit(2)
}

const ACTIONS_SHOWN = 12

type Fingerprint = { tag?: string; accessible_name?: string; text_content?: string; href?: string }
type Action =
  | string
  | {
      Click?: { fingerprint?: Fingerprint }
      Custom?: { name: string; arguments: unknown[] }
      SetViewport?: { width: number; height: number }
      TypeText?: { text: string }
      [kind: string]: unknown
    }

type Violation = { name: string; violation: unknown }

type TraceLine = {
  index: number
  metadata: { action: unknown; state: { url: string }; violations?: Violation[] }
}

type Step = { kind: "open"; url: string } | { kind: "action"; action: Action }

type State = { index: number; url: string; step: Step; violations: Violation[] }

function bombadil(...args: string[]): string {
  return execFileSync("bunx", ["bombadil", ...args], {
    encoding: "utf8",
    maxBuffer: 1 << 30,
  })
}

function states(trace: string): State[] {
  return bombadil("trace", "--json", trace)
    .split("\n")
    .filter(Boolean)
    .map((line) => toState(JSON.parse(line)))
}

function isAction(value: unknown): value is Action {
  return typeof value === "string" || (typeof value === "object" && value !== null)
}

function toState({ index, metadata }: TraceLine): State {
  const { action, state, violations = [] } = metadata
  const { url } = state
  if (isAction(action)) return { index, url, violations, step: { kind: "action", action } }
  if (index === 0) return { index, url, violations, step: { kind: "open", url } }
  throw new Error(
    `State ${index} has ${JSON.stringify(action)} for its action; only state 0 may have none`,
  )
}

function describe(action: Action): string {
  if (typeof action === "string") return action
  const { Click, Custom, SetViewport, TypeText } = action
  if (Click) {
    const { tag, accessible_name, text_content, href } = Click.fingerprint ?? {}
    const name = accessible_name ?? text_content ?? href
    return `Click <${tag}>${name ? ` "${name.slice(0, 60)}"` : ""}`
  }
  if (Custom) return `${Custom.name}(${Custom.arguments.map((a) => JSON.stringify(a)).join(", ")})`
  if (SetViewport) return `Viewport ${SetViewport.width}x${SetViewport.height}`
  if (TypeText) return `Type ${JSON.stringify(TypeText.text)}`
  const [kind, detail] = Object.entries(action)[0] ?? ["Unknown", null]
  return `${kind}${detail ? ` ${JSON.stringify(detail).slice(0, 80)}` : ""}`
}

function describeStep(step: Step): string {
  return step.kind === "open" ? `Open ${step.url}` : describe(step.action)
}

/** The condition text of the part of the formula that failed. */
function condition(violation: unknown): string | undefined {
  const text = JSON.stringify(violation)
  return text.match(/"condition":"((?:[^"\\]|\\.)*)"/)?.[1]?.replaceAll('\\"', '"')
}

mkdirSync(outDir, { recursive: true })
const sections: string[] = []

const traces = readdirSync(traceDir)
  .filter((name) => name.endsWith(".bin"))
  .toSorted()

for (const file of traces) {
  const trace = join(traceDir, file)
  const all = states(trace)
  const broken = all.find((state) => state.violations.length > 0)
  if (!broken) continue
  const { violations } = broken

  copyFileSync(trace, join(outDir, file))
  const shots = join(outDir, `${basename(file, ".bin")}-screenshots`)
  mkdirSync(shots, { recursive: true })
  bombadil("trace", trace, "--state", String(broken.index), "--screenshots", shots)

  const leadUp = all.slice(Math.max(0, broken.index - ACTIONS_SHOWN + 1), broken.index + 1)
  sections.push(
    [
      `### ${violations.map((v) => `\`${v.name}\``).join(", ")} in \`${file}\``,
      "",
      `At state ${broken.index}, on ${broken.url}`,
      "",
      ...violations.flatMap((v) => {
        const failed = condition(v.violation)
        return failed ? [`- \`${v.name}\` failed: \`${failed}\``] : []
      }),
      "",
      `The last ${leadUp.length} steps:`,
      "",
      ...leadUp.map((state) => `${state.index}. ${describeStep(state.step)}`),
      "",
    ].join("\n"),
  )
}

const report =
  sections.length === 0
    ? "## Bombadil\n\nNo trace holds a violation, so the run failed before or outside Bombadil's exploration. See the job log.\n"
    : `## Bombadil found ${sections.length === 1 ? "a violation" : `${sections.length} violations`}\n\n${sections.join("\n")}`

console.log(report)
writeFileSync(join(outDir, "report.md"), report)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report)
