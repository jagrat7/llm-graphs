import { lookup, type LookupAddress } from "node:dns"
import { request as httpRequest, type IncomingMessage } from "node:http"
import { request as httpsRequest } from "node:https"
import { BlockList, isIP, type LookupFunction } from "node:net"

/** Loopback, private, link-local, shared, documentation, multicast and reserved ranges. */
const PRIVATE = new BlockList()
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) {
  PRIVATE.addSubnet(network, prefix, "ipv4")
}
for (const [network, prefix] of [
  ["::", 127],
  ["64:ff9b::", 96],
  ["100::", 64],
  ["2001:db8::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  PRIVATE.addSubnet(network, prefix, "ipv6")
}

/** Whether an address belongs to the public internet. */
export function isPublicAddress(address: string) {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1]
  if (mapped) return isPublicAddress(mapped)
  const family = isIP(address)
  if (family === 0) return false
  return !PRIVATE.check(address, family === 4 ? "ipv4" : "ipv6")
}

/**
 * Resolves like `dns.lookup` but fails when any address is private, so the check covers the very
 * address the socket connects to and a rebinding DNS answer can't slip past it.
 */
const publicLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (error, addresses: Array<LookupAddress>) => {
    if (error) return callback(error, "", 0)
    const blocked = addresses.find((entry) => !isPublicAddress(entry.address))
    if (blocked || addresses.length === 0) {
      return callback(new Error(`${hostname} is not a public address`), "", 0)
    }
    if (options.all) return callback(null, addresses)
    callback(null, addresses[0].address, addresses[0].family)
  })
}

export type PublicResponse = { url: string; contentType: string; body: Buffer }

const MAX_REDIRECTS = 3

function get(url: URL, accept: string, maxBytes: number, signal: AbortSignal) {
  const request = url.protocol === "https:" ? httpsRequest : httpRequest
  return new Promise<{ response: IncomingMessage; body: Buffer }>((resolve, reject) => {
    const outgoing = request(
      url,
      {
        lookup: publicLookup,
        signal,
        headers: { Accept: accept, "User-Agent": "Mozilla/5.0 (compatible; llm-graphs examples)" },
      },
      (response) => {
        const chunks: Array<Buffer> = []
        let size = 0
        // A body past the limit is cut there: a page's head or an image's header comes first.
        response.on("data", (chunk: Buffer) => {
          chunks.push(chunk)
          size += chunk.length
          if (size >= maxBytes) response.destroy()
        })
        const finish = () =>
          resolve({ response, body: Buffer.concat(chunks).subarray(0, maxBytes) })
        response.on("end", finish)
        response.on("close", finish)
        response.on("error", reject)
      },
    )
    outgoing.on("error", reject)
    outgoing.end()
  })
}

/**
 * Gets a page or image from an arbitrary site: http or https on the default port only, public
 * addresses only, at most three redirects, each checked the same way, and at most `maxBytes`.
 */
export async function fetchPublic(
  url: string,
  { accept, maxBytes, timeoutMs }: { accept: string; maxBytes: number; timeoutMs: number },
): Promise<PublicResponse> {
  const signal = AbortSignal.timeout(timeoutMs)
  let target = new URL(url)
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!["http:", "https:"].includes(target.protocol) || target.port !== "") {
      throw new Error(`Won't fetch ${target.href}`)
    }
    // A literal address never reaches the lookup, so it's checked here.
    const host = target.hostname.replace(/^\[(.*)\]$/, "$1")
    if (target.username || target.password || (isIP(host) !== 0 && !isPublicAddress(host))) {
      throw new Error(`Won't fetch ${target.origin}`)
    }
    const { response, body } = await get(target, accept, maxBytes, signal)
    const status = response.statusCode ?? 0
    const location = response.headers.location
    if (status >= 300 && status < 400 && location) {
      target = new URL(location, target)
      continue
    }
    if (status < 200 || status >= 300) throw new Error(`${target.host} returned ${status}`)
    return { url: target.href, contentType: response.headers["content-type"] ?? "", body }
  }
  throw new Error(`Too many redirects from ${url}`)
}
