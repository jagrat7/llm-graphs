import {
  CREDIT_MARGIN,
  DAY_MS,
  MAX_P_SEXUALISED,
  MIN_P_AGENT_SHOWN,
  MIN_P_CATEGORY,
  MIN_P_CREDITED,
  MIN_P_OUTPUT,
  MIN_P_SUITABLE,
  MIN_TEXT_CHARACTERS,
  MIN_TEXT_CONFIDENCE,
  MIN_VISIBLE_EVIDENCE,
} from "#/packages/contracts"

import { BLOCKED_TEXT, isCategory, MEDIA_CATEGORIES, type ExampleCategory } from "./examples"
import type { Entry } from "./releases"
import type { blocklist } from "./shown"
import type { Candidate } from "./site"

/** What Jev said of a post, each a probability but for its pick of a verdict. */
export type Answers = {
  verdict: string
  pOutput: number
  pSuitable: number
  /** Missing from posts screened before Jev was asked it. */
  pSexualised?: number
  /** Asked only of a post with nothing but words. */
  pSample?: number
  pWriting?: number
  pAutomation?: number
  categories: Record<string, number>
  /** By entry id. */
  credited: Record<string, number>
}

/** Everything a ruling is made from, so a replay can judge the post by other rules without Jev. */
export type Evidence = {
  /** The model it was found for, then the others it names. */
  models: ReadonlyArray<Entry>
  postedAt: string
  plays: boolean
  /** The category a user submitted it for, along with the first of `models`. */
  picked?: ExampleCategory
  answers: Answers
}

/** Why a post isn't kept. */
export type Drop =
  | "gone"
  | "nothing to show"
  | "few likes"
  | "short text"
  | "text for a media model"
  | "older than the model"
  | "blocked"
  | "not an output"
  | "unsuitable"
  | "sexualised"
  | "unsure text"
  | "credit unsure"
  | "credit shared"
  | "category unsure"
  | "not what the model makes"
  | "evidence not shown"
  | "no clip"
  | "not as submitted"

export type Ruling = { model: Entry; category: ExampleCategory } | { drop: Drop }

const predates = (postedAt: string, model: Entry) =>
  Date.parse(postedAt) < Date.parse(model.releaseDate ?? "") - DAY_MS

/**
 * Why a post isn't worth asking Jev about, or null. One a user `picked` needs no likes, but must
 * then suit the model they picked it for.
 */
export function unfit(
  post: Candidate,
  [found, ...rivals]: Evidence["models"],
  blocked: ReturnType<typeof blocklist>,
  picked: boolean,
): Drop | null {
  if (post.words != null) {
    if (found.makes && (picked || rivals.every((rival) => rival.makes)))
      return "text for a media model"
    if (post.score < post.minimum) return "few likes"
    const sample = post.words
      .replace(/https?:\/\/\S+/gu, "")
      .replace(/\s+/gu, " ")
      .trim()
    if (Array.from(sample).length < MIN_TEXT_CHARACTERS) return "short text"
  } else {
    if (post.previews.length === 0) return "nothing to show"
    if (!picked && post.score < post.minimum) return "few likes"
  }
  const models = picked ? [found] : [found, ...rivals]
  if (models.every((model) => predates(post.postedAt, model))) return "older than the model"
  if (blocked.hides(post) || BLOCKED_TEXT.some((pattern) => pattern.test(post.text)))
    return "blocked"
  return null
}

/**
 * The categories left once Jev sees no agent at work: it often weighs a game or render as
 * "agents" because the post says an agent built it.
 */
function possibleCategories({ categories, pAutomation = 1 }: Answers): Record<string, number> {
  const { agents = 0, ...others } = categories
  if (pAutomation >= MIN_P_AGENT_SHOWN || agents === 1) return categories
  return Object.fromEntries(Object.entries(others).map(([key, p]) => [key, p / (1 - agents)]))
}

const showsOutput = ({ verdict, pOutput }: Answers) =>
  verdict === "output" && pOutput >= MIN_P_OUTPUT

/** Whether Jev is sure that the post shows an output and credits `model` with it. */
export const showsOutputOf = (model: Entry, answers: Answers) =>
  showsOutput(answers) && (answers.credited[model.id] ?? 0) >= MIN_P_CREDITED

/** The model whose output a post shows and the category it belongs in, or why it isn't kept. */
export function judge({ models, postedAt, plays, picked, answers }: Evidence): Ruling {
  const { pOutput, pSuitable, pSexualised = 0, pSample } = answers
  if (!showsOutput(answers)) return { drop: "not an output" }
  if (pSuitable < MIN_P_SUITABLE) return { drop: "unsuitable" }
  if (pSexualised >= MAX_P_SEXUALISED) return { drop: "sexualised" }
  const textOnly = pSample != null
  if (textOnly && Math.min(pSample, pOutput, pSuitable) < MIN_TEXT_CONFIDENCE)
    return { drop: "unsure text" }

  const credit = (model: Entry) => answers.credited[model.id] ?? 0
  const model = models.reduce((best, other) => (credit(other) > credit(best) ? other : best))
  if (credit(model) < (textOnly ? MIN_TEXT_CONFIDENCE : MIN_P_CREDITED))
    return { drop: "credit unsure" }
  const shared = models.some(
    (other) =>
      other !== model &&
      credit(other) >= MIN_P_CREDITED &&
      (textOnly || credit(model) < credit(other) + CREDIT_MARGIN),
  )
  if (shared) return { drop: "credit shared" }

  const [winner, runnerUp] = Object.entries(possibleCategories(answers)).toSorted(
    (a, b) => b[1] - a[1],
  )
  if (!winner) return { drop: "category unsure" }
  const [category, p] = winner
  if (p < MIN_P_CATEGORY || p === runnerUp?.[1] || !isCategory(category))
    return { drop: "category unsure" }
  const made = MEDIA_CATEGORIES.find((kind) => kind === category) ?? null
  if (model.makes !== made) return { drop: "not what the model makes" }
  if (textOnly) {
    if (p < MIN_TEXT_CONFIDENCE || !["chat", "reasoning", "coding"].includes(category))
      return { drop: "unsure text" }
  } else if (category === "chat" || category === "agents") {
    const evidence = category === "chat" ? answers.pWriting : answers.pAutomation
    if (Math.min(evidence ?? 0, p, pOutput, credit(model)) < MIN_VISIBLE_EVIDENCE)
      return { drop: "evidence not shown" }
  }
  if (predates(postedAt, model)) return { drop: "older than the model" }
  if (category === "video" && !plays) return { drop: "no clip" }
  if (picked && (category !== picked || model !== models[0])) return { drop: "not as submitted" }
  return { model, category }
}
