export type ExamplePost = { url: string; alt: string }

export type ExampleCategory =
  | "coding"
  | "agents"
  | "reasoning"
  | "chat"
  | "speed"
  | "image"
  | "video"
  | "text-to-speech"
  | "speech-to-speech"
  | "speech-to-text"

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

/** Bluesky bots that repost X, whose copies would show X posts twice. */
export const BLOCKED_AUTHOR_PATTERNS: ReadonlyArray<RegExp> = [
  /\.xmirror\.bot$/i,
  /-mir-rt\.selfhosted\.social$/i,
  /\.extwitter\.link$/i,
]
