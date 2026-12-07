import { defineHandler } from "nitro/h3"

const LEGACY_HOSTS = ["llm-graphs.jr7.dev"]

function normalizeHost(raw: string | undefined) {
  const trimmed = raw?.trim()
  if (!trimmed) return null

  try {
    const parsed = new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`)
    return parsed.hostname.toLowerCase() || null
  } catch {
    return null
  }
}

/**
 * Permanent redirect target when an alias or retired domain hits the app and `CANONICAL_HOST` is
 * set. Health checks, localhost, staging and the canonical host itself pass through untouched.
 */
export function canonicalRedirectUrl(requestUrl: string, canonicalHost: string | undefined) {
  const canonical = normalizeHost(canonicalHost)
  if (!canonical) return null

  const url = new URL(requestUrl)
  if (url.pathname === "/api/health") return null

  const host = url.hostname.toLowerCase()
  if (host === canonical) return null

  const redirectHosts = new Set([...LEGACY_HOSTS, `www.${canonical}`])
  if (!redirectHosts.has(host)) return null

  url.protocol = "https:"
  url.host = canonical
  url.port = ""
  return url.href
}

export default defineHandler(({ req }) => {
  const location = canonicalRedirectUrl(req.url, process.env.CANONICAL_HOST)
  if (!location) return undefined

  return new Response(null, { status: 308, headers: { Location: location } })
})
