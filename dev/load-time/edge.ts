import { createServer, request, type OutgoingHttpHeaders } from "node:http"
import { gzipSync } from "node:zlib"

import { COMPRESSIBLE_TYPE } from "../../src/packages/contracts"

/**
 * Stands in for Railway's CDN, which gzips the build's scripts and styles and answers for them
 * itself once it has them (docs/deploy.md). Without it every download would be three times its real
 * size and would wait behind the pages the server is building.
 */
export async function startEdge(target: string) {
  const { hostname, port } = new URL(target)
  const kept = new Map<string, { headers: OutgoingHttpHeaders; body: Buffer }>()
  const server = createServer((incoming, outgoing) => {
    const path = incoming.url ?? "/"
    const known = kept.get(path)
    if (known) {
      outgoing.writeHead(200, known.headers).end(known.body)
      return
    }
    const upstream = request(
      { hostname, port, path, method: incoming.method, headers: incoming.headers },
      (answer) => {
        const { headers, statusCode = 502 } = answer
        const compressible =
          headers["content-length"] != null &&
          headers["content-encoding"] == null &&
          COMPRESSIBLE_TYPE.test(headers["content-type"] ?? "")
        const keep = statusCode === 200 && path.startsWith("/assets/")
        if (!compressible && !keep) {
          outgoing.writeHead(statusCode, headers)
          answer.pipe(outgoing)
          return
        }
        const chunks: Buffer[] = []
        answer.on("data", (chunk: Buffer) => chunks.push(chunk))
        answer.on("end", () => {
          const sent = Buffer.concat(chunks)
          const body = compressible ? gzipSync(sent) : sent
          const sentHeaders = {
            ...headers,
            ...(compressible && { "content-encoding": "gzip" }),
            "content-length": body.length,
          }
          if (keep) kept.set(path, { headers: sentHeaders, body })
          outgoing.writeHead(statusCode, sentHeaders).end(body)
        })
      },
    )
    upstream.on("error", () => outgoing.destroy())
    incoming.pipe(upstream)
  })
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  const address = server.address()
  if (typeof address !== "object" || !address) throw new Error("No port")
  return { origin: `http://127.0.0.1:${address.port}` }
}
