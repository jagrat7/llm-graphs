export function publicOrigin(request: Request) {
  const url = new URL(request.url)
  const forwardedProto = request.headers.get("X-Forwarded-Proto")?.split(",")[0]?.trim()
  if (forwardedProto === "https" || forwardedProto === "http") url.protocol = `${forwardedProto}:`

  return url.origin
}
