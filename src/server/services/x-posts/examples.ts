export type ExamplePost = { url: string; alt: string }

/** The media a model can make. One on several arenas files under the first. */
export const MEDIA_CATEGORIES = [
  "image",
  "video",
  "text-to-speech",
  "speech-to-speech",
  "speech-to-text",
] as const
export const CATEGORIES = [
  "coding",
  "agents",
  "reasoning",
  "chat",
  "speed",
  ...MEDIA_CATEGORIES,
] as const

export type MediaCategory = (typeof MEDIA_CATEGORIES)[number]
export type ExampleCategory = (typeof CATEGORIES)[number]

export const isCategory = (value: string): value is ExampleCategory =>
  CATEGORIES.some((category) => category === value)

export type ModelExamples = {
  label: string
  category: ExampleCategory
  models: ReadonlyArray<string>
  posts: ReadonlyArray<ExamplePost>
}

/** Post ids never shown, even when discovery finds them. */
export const BLOCKED_POSTS: ReadonlyArray<string> = []

/** X or Bluesky handles whose posts discovery skips. */
export const BLOCKED_AUTHORS: ReadonlyArray<string> = []

/**
 * Words and hashtags that mark a post as sexual or fetish content, in its text, a quoted post's
 * or its media's alt text. Bare "naked" is left out: "naked eye" is common.
 */
export const BLOCKED_TEXT: ReadonlyArray<RegExp> = [
  /#(?:giantess\w*|gts|nsfw|fetish\w*|feet|footfetish|vore|ecchi|hentai|lewd|r-?18|onlyfans|fansly|bikini|lingerie|sexy|thirsttrap|gravure|pinup|boudoir|naked|nude\w*)\b/i,
  /\b(?:nsfw|porn\w*|nudes?|nudity|hentai|onlyfans|fansly|fetish\w*|giantess\w*|lewd|erotic\w*|ecchi|thirst ?trap)\b/i,
  /巨大娘|フェチ|(?<![ァ-ヺー])エロ(?![ァ-ヺー])|18禁|グラビア|下着|水着|色情(?!報)/,
]

/** Bluesky bots that repost X, whose copies would show X posts twice. */
export const BLOCKED_AUTHOR_PATTERNS: ReadonlyArray<RegExp> = [
  /\.xmirror\.bot$/i,
  /-mir-rt\.selfhosted\.social$/i,
  /\.extwitter\.link$/i,
]
