/** Browsers keep their copy but ask each visit, and get an empty 304 until it changes. */
export const REVALIDATE = "public, max-age=0, must-revalidate"
/** For an address whose content never changes: the browser and the CDN keep it for good. */
export const IMMUTABLE = "public, max-age=31536000, immutable"
export const NO_STORE = "no-store"

/** The responses the server gzips itself, since the CDN passes streamed responses on as they are. */
export const COMPRESSIBLE_TYPE = /^(text\/|application\/json\b|image\/svg\+xml\b)/
export const MIN_COMPRESSIBLE_BYTES = 1024
