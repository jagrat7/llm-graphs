# Deploying

Production is <https://llm-graphs.jr7.dev>, served by Railway: one project, `llm-graphs`, in the Virginia region, next to the Upstash Redis database in AWS `us-east-1`.

A push to `main` that touches a watched path deploys. Railpack runs `bun install --frozen-lockfile` and `bun run build`, which produces a Nitro `node-server` in `.output/`. The container starts `bun run start` on `PORT`, and Railway moves traffic over once `GET /api/health` answers 200. `.dockerignore` keeps the agent folders out of the build: their skill symlinks break Railpack's copy step.

## Settings

Set in the Railway dashboard. The `llm-graphs` service, under Settings:

- **Source:** `jagrat7/llm-graphs`, branch `main`. Watch paths `src/**`, `public/**`, `package.json`, `bun.lock`, `vite.config.ts`, `tsconfig.json`, `tsr.config.json`, `.dockerignore`.
- **Deploy:** healthcheck `/api/health`, timeout 60 s. Region Virginia. Restart on failure, 10 retries. Limits 1 vCPU, 1 GB.
- **Networking:** `llm-graphs.jr7.dev` and a generated `*.up.railway.app` domain, both on port 8080.

Variables, on the service. Railway passes them to the build too, which is where `VITE_` ones are read:

| Name                                                 | PR environments                                                         |
| ---------------------------------------------------- | ----------------------------------------------------------------------- |
| `PORT=8080`                                          | Copied                                                                  |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Copied: previews share production's cache                               |
| `AA_API_KEY`                                         | Copied, or the Artificial Analysis source is missing                    |
| `CRON_SECRET`                                        | Copied, and unused: discovery skips previews                            |
| `MCP_SECRET`                                         | Seal it: the MCP writes to production's examples                        |
| `FIRECRAWL_API_KEY`, `TYPESAFE_API_KEY`              | Seal them: discovery writes to production's examples and spends credits |
| `VITE_WATCHTOWER_WEBSITE_ID`                         | Seal it, so previews don't count page views                             |
| `VITE_WATCHTOWER_SCRIPT_URL`                         | Optional; defaults to `https://watchtower.jr7.dev/script.js`            |

[Sealed](https://docs.railway.com/variables#sealed-variables) variables still reach production but aren't copied into PR environments. Sealing can't be undone.

## Previews

With PR environments on (Project Settings → Environments), each PR gets its own copy of the service on a `*.up.railway.app` domain, linked in the PR by Railway's bot and deleted on merge or close. Previews only get a domain while production has a generated one.

## Daily discovery

A Nitro [scheduled task](https://nitro.build/docs/tasks#scheduled-tasks), [`x-posts-discover.ts`](../src/server/tasks/x-posts-discover.ts), runs at 06:00 UTC inside the web server (`scheduledTasks` in `vite.config.ts`). It calls `/api/x-posts/discover` in-process with `CRON_SECRET`, so there's no second service and no network hop. It does nothing outside production, so previews and local servers never search. The run's summary, or the error when every search fails, is in the `llm-graphs` service logs. On Vercel, Nitro turns the same schedule into a Vercel cron.

If a deploy is in progress at 06:00, that day's run is skipped. The MCP's `run_discovery` tool runs it by hand.

## Cost guardrails

The server uses about 250–300 MB and almost no CPU at idle: around $3–4 a month, inside Hobby's $5 of usage. Under Workspace → Usage → Set Usage Limits, keep an email alert at $10 and a hard limit at $25. The hard limit covers every project in the workspace and takes them all offline when reached.

## Differences from Vercel

- **The examples MCP** is at `https://llm-graphs.jr7.dev/api/mcp`, with `Authorization: Bearer $MCP_SECRET`.
- **No CDN.** Every request reaches the server, which answers the snapshot and `/llms.txt` from memory. The `CDN-Cache-Control` headers do nothing here.
- **TLS ends at Railway's edge.** A Nitro middleware ([`forwarded-proto.ts`](../src/server/middleware/forwarded-proto.ts)) applies `X-Forwarded-Proto` to each request's URL, so links and TanStack Start's same-origin check see `https://`.
- **Requests in flight during a redeploy are cut**, and the proxy closes a request after 15 minutes, or after 5 with no data.
