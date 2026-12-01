const loopbackFetch = globalThis.fetch

globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost")
  if (url.hostname === "127.0.0.1" || url.hostname === "localhost")
    return loopbackFetch(input, init)
  return Promise.reject(
    new TypeError(`fetch failed: ${url.host} is offline in the MCP stream check`),
  )
}
