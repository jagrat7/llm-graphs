# Deploying

Production is <https://llm-graphs.jr7.dev>, served by Railway: one project, `llm-graphs`, in the Virginia region (`us-east4-eqdc4a`), next to the Upstash Redis database in AWS `us-east-1`.

## How a deploy runs

1. A push to `main` touches a watched path (`src/`, `public/`, `package.json`, `bun.lock`, the Vite, TypeScript and router configs, `.dockerignore`). Docs-only commits don't deploy.
2. Railpack builds the image: `bun install --frozen-lockfile`, then `bun run build`, which produces a Nitro `node-server` in `.output/`. Bun's version comes from `packageManager` in `package.json`, Node's from `engines.node`.
3. The container starts `bun run start` (`node .output/server/index.mjs`), listening on `PORT` (8080).
4. Railway sends traffic to the new deployment once `GET /api/health` answers 200, then stops the old one.

`.dockerignore` keeps the agent folders (`.agents/`, `.claude/`, `.codex/`, `.devin/`) and `docs/` out of the build. The skill folders are symlinks, and Railpack fails copying them over the lockfiles it finds inside.

Every Railway setting lives in [`.railway/railway.ts`](../.railway/railway.ts): source, watch paths, healthcheck, region, resource limits, the custom domain and the cron function. Railway doesn't read it during deploys. Apply a change with the [Railway CLI](https://docs.railway.com/cli):

```bash
railway link            # once: project llm-graphs, environment production
railway config plan     # shows what would change; reads only
railway config apply
```

The plan must not delete a variable. Every variable the app reads is listed there with `preserve()`, which keeps the value set in Railway.

## Variables

Set in the `llm-graphs` service. Railway passes them to the build as well, which is where `VITE_` variables are read.

| Name                                                 | Production | PR environments                                                                     |
| ---------------------------------------------------- | ---------- | ----------------------------------------------------------------------------------- |
| `PORT`                                               | `8080`     | Copied                                                                              |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Yes        | Copied: previews share production's cache                                           |
| `AA_API_KEY`                                         | Yes        | Copied, or the Artificial Analysis source is missing                                |
| `VITE_WATCHTOWER_WEBSITE_ID`                         | Yes        | Seal it, so previews don't count page views                                         |
| `MCP_SECRET`                                         | Yes        | Seal it: the MCP writes to production's examples                                    |
| `FIRECRAWL_API_KEY`, `TYPESAFE_API_KEY`              | Yes        | Seal them: discovery and screening write to production's examples and cost credits |
| `CRON_SECRET`                                        | Yes        | Copied, and unused: the cron skips previews                                         |
| `VITE_WATCHTOWER_SCRIPT_URL`                         | Optional   | Defaults to `https://watchtower.jr7.dev/script.js`                                  |

PR environments copy the production environment's variables, except [sealed](https://docs.railway.com/variables#sealed-variables) ones. A sealed variable still reaches production's builds and deployments, so sealing is how a preview goes without one; it can't be unsealed later. Without `MCP_SECRET` a preview's MCP answers 503.

## Previews

PR environments replace Vercel's per-branch previews. With them on (Project Settings → Environments), opening a PR in this repository creates an environment with its own copy of the service, built from the PR's branch, on a generated `*.up.railway.app` domain. Railway's bot links it in the PR. Merging or closing the PR deletes the environment.

A preview gets a domain only if the production service has a generated Railway domain as well as `llm-graphs.jr7.dev` (Settings → Networking → Generate Domain). Previews bill for the RAM and CPU they use while open, about $0.10 a day each at idle.

## Daily discovery

The `discover-cron` function runs [`scripts/discover-cron.ts`](../scripts/discover-cron.ts) at 06:00 UTC. It calls `GET /api/x-posts/discover` with `Authorization: Bearer $CRON_SECRET` over the private network (`llm-graphs.railway.internal:8080`), so the public proxy's 5-minute idle limit doesn't apply. It does nothing outside the `production` environment, and exits non-zero when discovery fails, which Railway shows as a failed run. The endpoint answers 502 when no search succeeds, as with a revoked Firecrawl key.

The function's code is copied into Railway when `.railway/railway.ts` is applied, so a change to the script needs `railway config apply`.

## Cost guardrails

- **Per service:** the web service is capped at 1 vCPU and 1 GB, the cron function at 1 vCPU and 512 MB (`limitOverride` in `.railway/railway.ts`; Settings → Deploy in the dashboard). The server uses about 250–300 MB once warm and almost no CPU at idle: around $3–4 a month at Hobby prices, inside the plan's $5 of usage.
- **Workspace:** Workspace → Usage → Set Usage Limits. A custom email alert at $10 and a hard limit at $25. The hard limit covers every project in the workspace, and reaching it takes them all offline until it's raised.

## The examples MCP

`https://llm-graphs.jr7.dev/api/mcp`, with `Authorization: Bearer $MCP_SECRET`. It speaks Streamable HTTP over POST and answers GET and DELETE with 405, so no client holds a stream open.

## Differences from Vercel

- **No CDN in front.** Railway's CDN is off unless turned on, so every request reaches the server, which answers the snapshot and `/llms.txt` from memory. The `CDN-Cache-Control` headers do nothing here. Railway's optional CDN reads `Cache-Control`'s `s-maxage` instead.
- **Requests in flight during a redeploy are cut.** Railway stops the old container straight away, and Railpack's image sets `CI=true`, which turns off the server's graceful shutdown.
- **Proxy limits:** a request is closed after 15 minutes, or after 5 minutes with no data.
- **TLS ends at Railway's edge.** The server sees plain HTTP, so a Nitro middleware ([`forwarded-proto.ts`](../src/server/middleware/forwarded-proto.ts)) applies `X-Forwarded-Proto` to every request's URL. Links built from the request, and TanStack Start's same-origin check on server functions, then see `https://`.
