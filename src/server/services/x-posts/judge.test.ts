import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"

import {
  CREDIT_MARGIN,
  MAX_P_SEXUALISED,
  MIN_P_CATEGORY,
  MIN_P_CREDITED,
  MIN_P_OUTPUT,
  MIN_P_SUITABLE,
  MIN_VISIBLE_EVIDENCE,
} from "#/packages/contracts"

import { judge, type Answers } from "./judge"
import type { Entry } from "./releases"

function model(id: string, name: string, releaseDate: string, extra: Partial<Entry> = {}): Entry {
  return { id, name, vendor: "openai", releaseDate, makes: null, ...extra }
}

/** How a post found for the first of `models` files, or null when it isn't kept. */
function filed(answers: Answers, ...models: Array<Entry>) {
  const ruling = judge({ models, postedAt: "2026-12-01T00:00:00Z", plays: true, answers })
  return "drop" in ruling ? null : ruling
}

const astra = model("gpt-6-2-astra", "GPT-6.2 Astra", "2026-11-17")
const oldAstra = model("gpt-6-astra", "GPT-6 Astra", "2026-09-22")

const MEDIA = ["image", "video", "text-to-speech", "speech-to-speech", "speech-to-text"] as const
const TEXT_CATEGORIES = ["coding", "agents", "reasoning", "chat", "speed"] as const

const chance = fc.oneof(
  fc.constantFrom(0, 0.05, 0.1, 0.2, 0.3, 0.45, 0.5, 0.69, 0.7, 0.75),
  fc.double({ min: 0, max: 1, noNaN: true }),
)
/** How far a version's credit is ahead of the searched model's. */
const lead = fc.oneof(
  fc.constantFrom(-0.3, -0.05, 0, 0.05, 0.1, 0.15, 0.3),
  fc.double({ min: -1, max: 1, noNaN: true }),
)
const makes = fc.oneof(
  { arbitrary: fc.constant(null), weight: 3 },
  { arbitrary: fc.constantFrom(...MEDIA), weight: 2 },
)

/** A post as Jev screened it, found for a model with up to three versions of its own. */
const screened = fc
  .record({
    verdict: fc.constantFrom("output", "output", "pointer", "news"),
    pOutput: chance,
    pSuitable: chance,
    categories: fc.dictionary(fc.constantFrom(...TEXT_CATEGORIES, ...MEDIA, "music"), chance),
    searchedMakes: makes,
    searchedCredit: fc.option(chance, { nil: undefined }),
    versions: fc.array(fc.record({ makes, lead: fc.option(lead, { nil: undefined }) }), {
      maxLength: 3,
    }),
  })
  .map(({ searchedMakes, searchedCredit, versions: made, ...screen }) => {
    const searched = model("searched", "Searched", "2026-11-01", { makes: searchedMakes })
    const versions = made.map((version, index) =>
      model(`version-${index}`, `Version ${index}`, "2026-06-01", { makes: version.makes }),
    )
    const own = searchedCredit ?? 0
    const credited = Object.fromEntries([
      ...(searchedCredit == null ? [] : [[searched.id, searchedCredit]]),
      ...made.flatMap((version, index) =>
        version.lead == null
          ? []
          : [[versions[index].id, Math.min(1, Math.max(0, own + version.lead))]],
      ),
    ])
    return { screen: { ...screen, credited }, searched, versions }
  })

type Screened = { verdict: string; pOutput: number; pSuitable: number }

/** The same screen, sure enough to keep. */
const assured = <Screen extends Screened>(screen: Screen) => ({
  ...screen,
  verdict: "output",
  pOutput: Math.max(screen.pOutput, MIN_P_OUTPUT),
  pSuitable: Math.max(screen.pSuitable, MIN_P_SUITABLE),
})

const creditOf = (screen: { credited: Record<string, number> }, credited: Entry) =>
  screen.credited[credited.id] ?? 0

it.prop([screened])(
  "keeps a sure output under a model it credits, switching only to a version it credits clearly more, in a category that model makes",
  ({ screen: unsure, searched, versions }) => {
    const screen = assured(unsure)
    const verdict = filed(screen, searched, ...versions)
    if (!verdict) return

    const credit = (credited: Entry) => creditOf(screen, credited)
    expect([searched, ...versions]).toContain(verdict.model)
    expect(credit(verdict.model)).toBeGreaterThanOrEqual(MIN_P_CREDITED)
    if (verdict.model === searched) {
      for (const version of versions)
        expect(credit(version)).toBeLessThan(credit(searched) + CREDIT_MARGIN)
    } else {
      expect(versions.every((version) => credit(version) <= credit(verdict.model))).toBe(true)
      expect(
        credit(verdict.model) >= credit(searched) + CREDIT_MARGIN ||
          credit(searched) < MIN_P_CREDITED,
      ).toBe(true)
    }

    const score = screen.categories[verdict.category]
    expect(score).toBeGreaterThanOrEqual(MIN_P_CATEGORY)
    for (const [key, probability] of Object.entries(screen.categories)) {
      if (key !== verdict.category) expect(score).toBeGreaterThan(probability)
    }
    if (verdict.model.makes) expect(verdict.category).toBe(verdict.model.makes)
    else expect(TEXT_CATEGORIES).toContain(verdict.category)
  },
)

const unsureBy = fc.oneof(
  fc.constantFrom("pointer", "roundup", "announcement", "news").map((verdict) => ({ verdict })),
  fc
    .double({ min: 0, max: MIN_P_OUTPUT, maxExcluded: true, noNaN: true })
    .map((pOutput) => ({ pOutput })),
  fc
    .double({ min: 0, max: MIN_P_SUITABLE, maxExcluded: true, noNaN: true })
    .map((pSuitable) => ({ pSuitable })),
  fc.double({ min: MAX_P_SEXUALISED, max: 1, noNaN: true }).map((pSexualised) => ({ pSexualised })),
)

it.prop([screened, unsureBy])(
  "keeps an unambiguous output under the searched model and drops it once it's unsure",
  ({ screen, searched, versions }, unsure) => {
    const own = Math.max(creditOf(screen, searched), MIN_P_CREDITED)
    const credited = Object.fromEntries([
      [searched.id, own],
      ...versions.map((version) => {
        const credit = creditOf(screen, version)
        return [version.id, credit < MIN_P_CREDITED || own >= credit + CREDIT_MARGIN ? credit : 0]
      }),
    ])
    const sureOutput = {
      ...assured(screen),
      categories: { [searched.makes ?? "coding"]: 1 },
      credited,
    }

    expect(filed(sureOutput, searched, ...versions)?.model).toBe(searched)
    expect(filed({ ...sureOutput, ...unsure }, searched, ...versions)).toBeNull()
  },
)

const sure = {
  verdict: "output",
  pOutput: 0.97,
  pSuitable: 0.9,
  categories: { coding: 1 },
  credited: {},
}

it.prop([fc.constantFrom("chat", "agents"), chance, chance])(
  "requires evidence of the winning category in the media even when the model credit is certain",
  (category, evidence, confidence) => {
    const screen = {
      ...sure,
      categories: { [category]: confidence },
      credited: { [astra.id]: 1 },
      pWriting: category === "chat" ? evidence : 1,
      pAutomation: category === "agents" ? evidence : 1,
    }
    const qualifies = Math.min(evidence, confidence) >= MIN_VISIBLE_EVIDENCE
    expect(filed(screen, astra)?.category).toBe(qualifies ? category : undefined)
    expect(filed({ ...screen, pWriting: undefined, pAutomation: undefined }, astra)).toBeNull()
  },
)

it.prop([fc.double({ min: MIN_P_CREDITED, max: 1, noNaN: true })])(
  "never resolves ambiguous Astra versions by whichever was searched first",
  (probability) => {
    const credited = { [astra.id]: probability, [oldAstra.id]: probability }
    expect(filed({ ...sure, credited }, astra, oldAstra)).toBeNull()
    expect(filed({ ...sure, credited }, oldAstra, astra)).toBeNull()
  },
)

it.prop([fc.constantFrom(...MEDIA), fc.constantFrom(...TEXT_CATEGORIES), chance])(
  "never substitutes a weaker category when the winning medium is incompatible",
  (medium, category, score) => {
    const screen = {
      ...sure,
      credited: { [astra.id]: 1 },
      categories: { [medium]: 1, [category]: score },
    }
    expect(filed(screen, astra)).toBeNull()
    const other = medium === "image" ? "video" : "image"
    expect(filed(screen, { ...astra, makes: other })).toBeNull()
  },
)

it.prop([
  fc.double({ min: 0, max: 0.99, noNaN: true }),
  fc.double({ min: 0, max: 1, noNaN: true }),
  fc.double({ min: 0, max: 1, noNaN: true }),
])(
  "files a demo as coding however much Jev says an agent built it, unless it sees the agent at work or doubts it's code",
  (agents, share, pAutomation) => {
    const rest = 1 - agents
    const categories = { agents, coding: rest * share, none: rest * (1 - share) }
    const answers = { ...sure, categories, credited: { [astra.id]: 1 }, pAutomation }
    const verdict = filed(answers, astra)
    if (pAutomation < 0.5) {
      const coded = share >= MIN_P_CATEGORY + 1e-9
      const doubted = share < MIN_P_CATEGORY - 1e-9
      if (coded) expect(verdict?.category).toBe("coding")
      if (doubted) expect(verdict).toBeNull()
    } else if (categories.coding < MIN_P_CATEGORY) {
      expect(verdict?.category).not.toBe("coding")
    }
  },
)

it.prop([screened, fc.constantFrom(...TEXT_CATEGORIES, ...MEDIA)])(
  "keeps what a user submitted only for the model and category they gave, and otherwise rules the same",
  ({ screen, searched, versions }, picked) => {
    const evidence = {
      models: [searched, ...versions],
      postedAt: "2026-12-01T00:00:00Z",
      plays: true,
      answers: assured(screen),
    }
    const ruling = judge(evidence)
    const suits = "drop" in ruling || (ruling.model === searched && ruling.category === picked)
    expect(judge({ ...evidence, picked })).toEqual(suits ? ruling : { drop: "not as submitted" })
  },
)

// Regression: 034e60b, a Star Wars film clip was filed under MAGI-2 without crediting it.
it("drops a post that doesn't credit the model it was found for", () => {
  const magi = model("magi-2", "MAGI-2", "2026-11-28", { makes: "video" })
  const filmClip = {
    ...sure,
    categories: { video: 1 },
    pOutput: 0.78,
    credited: { "magi-2": 0.02 },
  }
  expect(filed(filmClip, magi)).toBeNull()
})

// Regression: 93a14e0, a post only a sibling cleared the cutoff for was dropped.
it("moves a post to the only version it credits, however narrow the lead", () => {
  const onlyOlder = {
    ...sure,
    credited: { [astra.id]: MIN_P_CREDITED - CREDIT_MARGIN / 2, [oldAstra.id]: MIN_P_CREDITED },
  }
  expect(filed(onlyOlder, astra, oldAstra)?.model.id).toBe("gpt-6-astra")
})

it.prop([screened, fc.nat(), makes])(
  "rules the same in whatever order a post's models come, and with another it gives no credit",
  ({ screen, searched, versions }, turn, strange) => {
    const models = [searched, ...versions]
    const turned = models.map((_, index) => models[(index + turn) % models.length])
    const stranger = model("stranger", "Stranger", "2026-11-01", { makes: strange })
    const ruling = filed(assured(screen), ...models)
    expect(filed(assured(screen), ...turned)).toEqual(ruling)
    expect(filed(assured(screen), ...models, stranger)).toEqual(ruling)
  },
)

it.prop([fc.integer({ min: -30, max: 30 }), fc.boolean(), fc.boolean()])(
  "keeps no post older than the model it credits, and no video without a clip to play",
  (days, plays, films) => {
    const maker = { ...astra, makes: films ? ("video" as const) : null }
    const postedAt = new Date(Date.parse("2026-11-17") + days * 24 * 60 * 60 * 1000)
    const ruling = judge({
      models: [maker],
      postedAt: postedAt.toISOString(),
      plays,
      answers: {
        ...sure,
        categories: { [films ? "video" : "coding"]: 1 },
        credited: { [astra.id]: 1 },
      },
    })
    expect("drop" in ruling ? ruling.drop : null).toBe(
      days < -1 ? "older than the model" : films && !plays ? "no clip" : null,
    )
  },
)
