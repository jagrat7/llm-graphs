import { defineRailway, fn, github, preserve, project, service } from "railway/iac"

export const partial = "llm-graphs"

const VIRGINIA = "us-east4-eqdc4a"
const PORT = 8080
const GIB = 1024 ** 3

export default defineRailway((ctx) => {
  const production = ctx.environment === "production"

  const web = service("llm-graphs", {
    source: github("jagrat7/llm-graphs", { branch: "main" }),
    build: {
      builder: "RAILPACK",
      watchPatterns: [
        "src/**",
        "public/**",
        "package.json",
        "bun.lock",
        "vite.config.ts",
        "tsconfig.json",
        "tsr.config.json",
        ".dockerignore",
      ],
    },
    healthcheck: "/api/health",
    healthcheckTimeout: 60,
    replicas: { [VIRGINIA]: 1 },
    domains: production ? [{ domain: "llm-graphs.jr7.dev", port: PORT }] : [],
    deploy: {
      restartPolicyType: "ON_FAILURE",
      restartPolicyMaxRetries: 10,
      limitOverride: { containers: { cpu: 1, memoryBytes: GIB } },
    },
    env: {
      PORT: String(PORT),
      AA_API_KEY: preserve(),
      CRON_SECRET: preserve(),
      FIRECRAWL_API_KEY: preserve(),
      MCP_SECRET: preserve(),
      TYPESAFE_API_KEY: preserve(),
      UPSTASH_REDIS_REST_TOKEN: preserve(),
      UPSTASH_REDIS_REST_URL: preserve(),
      VITE_WATCHTOWER_WEBSITE_ID: preserve(),
    },
  })

  const discoverCron = fn("discover-cron", {
    codeFile: "../scripts/discover-cron.ts",
    replicas: { [VIRGINIA]: 1 },
    deploy: {
      cronSchedule: "0 6 * * *",
      restartPolicyType: "NEVER",
      limitOverride: { containers: { cpu: 1, memoryBytes: GIB / 2 } },
    },
    env: {
      CRON_SECRET: web.env.CRON_SECRET,
      WEB_HOST: web.env.RAILWAY_PRIVATE_DOMAIN,
      WEB_PORT: web.env.PORT,
    },
  })

  return project("llm-graphs", { resources: [web, discoverCron] })
})
