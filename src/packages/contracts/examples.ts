import { DAY_MS, SECOND_MS } from "./time"

/** Of each model and category's posts, how many the page shows. */
export const KEEP_PER_MODEL = 24
export const KEEP_PER_AUTHOR = 4
/**
 * How many go to the best Bluesky and Hacker News posts first. Their likes and points run far
 * below X likes, so by count alone they'd never make it.
 */
export const KEEP_OFF_X = 3

/** A post is hidden only after its site says it's gone in this many runs in a row. */
export const GONE_AFTER = 2
/** When this share of one site's posts, and at least `MASS_GONE_MIN`, look gone at once, the site is failing, not the posts. */
export const MASS_GONE_SHARE = 0.2
export const MASS_GONE_MIN = 5
/** A site or service that fails this often in a run, and never works, is down. */
export const BROKEN_AFTER = 5
/** So many posts showing a model's output, and none kept, means the filters are at fault. */
export const STARVED_OUTPUTS = 10
/** The evening refresh loads posts from this far back. */
export const RECENT_MS = 7 * DAY_MS
/** FxTwitter allows 1,000 requests a minute, so a few at a time, stopping at the first refusal. */
export const X_AT_ONCE = 4
/** Algolia's tag filter grows with each story; this many keeps the query short. */
export const HN_AT_ONCE = 50

/** Discovery looks for models out this long or less, and ranks them by a week of mentions. */
export const NEW_MODEL_MS = 90 * DAY_MS
export const MENTIONS_MS = 7 * DAY_MS
export const MENTIONS_AT_ONCE = 4
/** How many of the most mentioned models each run searches for, besides speech models, and how far back. */
export const TRENDING_MODELS = 20
export const LOOK_BACK_MS = 30 * DAY_MS
/** On X, fewer: Firecrawl's free plan allows 500 searches a month. */
export const DAILY_SEARCHES = 15
/** An X search that finds this many posts or fewer, of 10, is followed by one in other words. */
export const THIN_SEARCH = 5
/** Models with fewer kept posts than this get the X searches first, and speech models a turn. */
export const ENOUGH_EXAMPLES = 3
export const SEARCH_GAP_MS = 7 * SECOND_MS
export const BLUESKY_GAP_MS = 3 * SECOND_MS
/** Algolia allows 10,000 requests an hour; the gap keeps the searches polite all the same. */
export const HN_SEARCH_GAP_MS = SECOND_MS
/** The fewest likes or points a found post needs. */
export const MIN_LIKES = 5
export const MIN_POINTS = 10
/** Without media, require a widely liked, substantial sample and high confidence on every check. */
export const MIN_TEXT_LIKES = 100
export const MIN_TEXT_CHARACTERS = 120
export const MIN_TEXT_CONFIDENCE = 0.95
/** Confidence in both the category and visible evidence for Writing and Automation. */
export const MIN_VISIBLE_EVIDENCE = 0.9
/** How sure the screen must be that a post shows a model's output and suits the page. */
export const MIN_P_OUTPUT = 0.7
export const MIN_P_SUITABLE = 0.5
/** From this up, a post counts as sexualised and is dropped, however suitable it otherwise is. */
export const MAX_P_SEXUALISED = 0.5
/** How sure it must be that the post credits the model it's filed under. */
export const MIN_P_CREDITED = 0.7
/** Below this, no agent is seen at work, so the post can't be an agent run. */
export const MIN_P_AGENT_SHOWN = 0.5
/** A category must win outright and independently clear this bar. */
export const MIN_P_CATEGORY = 0.7
/** How much more credit a model needs than any other the post names. */
export const CREDIT_MARGIN = 0.1
/** How many posts are screened at the same time. */
export const SCREENS_AT_ONCE = 6
/** Bumped whenever the filters change, so posts they rejected are screened again. */
export const FILTERS_VERSION = 12
/** How many discovery runs, and how many screened posts, Neon keeps. */
export const MAX_RUNS = 30
export const MAX_SEEN = 10_000

/** How long `job_runs` keeps a claimed run. */
export const JOB_RUNS_KEEP_MS = 30 * DAY_MS

/** Every post on the examples page, which the browser fetches once the page is up. */
export const EXAMPLE_POSTS_PATH = "/api/x-posts/posts"
