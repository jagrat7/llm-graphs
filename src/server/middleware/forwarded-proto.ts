import { defineHandler } from "nitro/h3"

export default defineHandler(({ req }) => {
  const forwardedProto = req.headers.get("X-Forwarded-Proto")?.split(",")[0]?.trim()
  if (forwardedProto !== "https" && forwardedProto !== "http") return

  const url = new URL(req.url)
  if (url.protocol === `${forwardedProto}:`) return

  url.protocol = `${forwardedProto}:`
  Object.defineProperty(req, "url", { value: url.href, enumerable: true, configurable: true })
})
