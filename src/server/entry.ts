import {
  createServerEntry,
  createStartHandler,
  defaultStreamHandler,
} from "@tanstack/react-start/server"

const startFetch = createStartHandler(defaultStreamHandler)

const COMPRESSIBLE_TYPE = /^(text\/|application\/json\b|image\/svg\+xml\b)/
const MIN_COMPRESSIBLE_BYTES = 1024
const ACCEPTS_GZIP = /\bgzip\b(?!\s*;\s*q=0(\.0*)?\b)/

function compressibleBody(request: Request, response: Response) {
  if (request.method === "HEAD" || response.headers.has("Content-Encoding")) return null
  if (!COMPRESSIBLE_TYPE.test(response.headers.get("Content-Type") ?? "")) return null

  const length = response.headers.get("Content-Length")
  if (length !== null && Number(length) < MIN_COMPRESSIBLE_BYTES) return null

  return response.body
}

function gzipped(request: Request, response: Response) {
  const body = compressibleBody(request, response)
  if (!body) return response

  const headers = new Headers(response.headers)
  headers.append("Vary", "Accept-Encoding")
  const init = { status: response.status, statusText: response.statusText, headers }
  if (!ACCEPTS_GZIP.test(request.headers.get("Accept-Encoding") ?? "")) {
    return new Response(body, init)
  }

  headers.set("Content-Encoding", "gzip")
  headers.delete("Content-Length")
  const etag = headers.get("ETag")
  if (etag?.startsWith('"')) headers.set("ETag", `W/${etag}`)

  return new Response(body.pipeThrough(new CompressionStream("gzip")), init)
}

export default createServerEntry({
  async fetch(request, options) {
    return gzipped(request, await startFetch(request, options))
  },
})
