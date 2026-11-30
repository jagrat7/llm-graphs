const DISCOVERY_TIMEOUT_MS = 14 * 60 * 1000

async function runDiscovery() {
  const environment = process.env.RAILWAY_ENVIRONMENT_NAME
  if (environment !== "production") {
    console.info(`[discover-cron] skipped: discovery runs only in production, not ${environment}`)
    return 0
  }

  const { WEB_HOST, WEB_PORT, CRON_SECRET } = process.env
  if (!WEB_HOST || !WEB_PORT || !CRON_SECRET) {
    console.error("[discover-cron] WEB_HOST, WEB_PORT and CRON_SECRET must all be set")
    return 1
  }

  const response = await fetch(`http://${WEB_HOST}:${WEB_PORT}/api/x-posts/discover`, {
    headers: { Authorization: `Bearer ${CRON_SECRET}` },
    signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
  })
  console.info(`[discover-cron] ${response.status} ${await response.text()}`)
  return response.ok ? 0 : 1
}

void runDiscovery().then((code) => process.exit(code))
