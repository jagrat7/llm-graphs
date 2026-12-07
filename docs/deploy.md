# Deploying

Production is <https://aiempirically.fyi>, served by Railway: one project, `llm-graphs`, in the Virginia region, next to the Upstash Redis database in AWS `us-east-1`.

What the server keeps in memory and in Redis, and what each read and write costs, is in [architecture.md](architecture.md).

A push to `main` that touches a watched path deploys. Railpack runs `bun install --frozen-lockfile` and `bun run build`, which produces a Nitro `node-server` in `.output/`. The container starts `bun run start` on `PORT`, and Railway moves traffic over once `GET /api/health` answers 200. `.dockerignore` keeps the agent folders out of the build: their skill symlinks break Railpack's copy step.

## Settings

Set in the Railway dashboard. The `llm-graphs` service, under Settings:

- **Source:** `jagrat7/llm-graphs`, branch `main`. Watch paths `src/**`, `public/**`, `package.json`, `bun.lock`, `vite.config.ts`, `tsconfig.json`, `tsr.config.json`, `.dockerignore`.
- **Deploy:** healthcheck `/api/health`, timeout 60 s. Region Virginia. Restart on failure, 10 retries. Limits 1 vCPU, 1 GB.
- **Networking:** `aiempirically.fyi`, `llm-graphs.jr7.dev` and a generated `*.up.railway.app` domain, all on port 8080. `llm-graphs.jr7.dev` is the old domain. It stays attached so it keeps its certificate, and an edge rule (Settings → Edge → Edge Rules) redirects it with a 308 to `aiempirically.fyi`, keeping the path and query. The Hobby plan allows 2 custom domains per service, so there's no `www`.

Variables, on the service. Railway passes them to the build too, which is where `VITE_` ones are read:

| Name                                                 | Staging                                                       |
| ---------------------------------------------------- | ------------------------------------------------------------- |
| `PORT=8080`                                          | Same                                                          |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | The dev database, the one in the local `.env`                 |
| `AA_API_KEY`                                         | Same, or the Artificial Analysis source is missing            |
| `CRON_SECRET`                                        | Same, and unused: discovery runs only in production           |
| `MCP_SECRET`                                         | Not set, so staging has no MCP                                |
| `FIRECRAWL_API_KEY`, `TYPESAFE_API_KEY`              | Not set                                                       |
| `VITE_WATCHTOWER_WEBSITE_ID`                         | Not set, so staging doesn't count page views                  |
| `VITE_WATCHTOWER_SCRIPT_URL`                         | Optional; defaults to `https://watchtower.jr7.dev/script.js`  |

## Staging

`staging` is a second environment of the same project, for checks that need the real host: compression, the CDN, headers, response sizes and timings. Its service is at <https://llm-graphs-staging.up.railway.app>, with the same CDN settings as production, and it sleeps when idle. It reads and writes the dev Redis, so nothing done there touches production's data.

Deploy a branch to it from that branch's checkout:

```sh
railway up --ci --environment staging --service llm-graphs --message "PR #<number> $(git rev-parse --short HEAD)"
```

This uploads the working tree as it is, not a commit. Staging also follows `main`, so a merge to `main` replaces whatever is deployed there. Before measuring, check that the newest entry in `railway deployment list --environment staging --service llm-graphs` is yours.

PR environments are off: one shared staging is cheaper, and it keeps its settings between checks. If they're turned on again, each copies production's variables, so seal `MCP_SECRET`, `FIRECRAWL_API_KEY`, `TYPESAFE_API_KEY` and `VITE_WATCHTOWER_WEBSITE_ID` first. [Sealed](https://docs.railway.com/variables#sealed-variables) variables still reach production but aren't copied, and sealing can't be undone.

### Taking turns

Staging runs one branch at a time, so one PR uses it at a time. The open PR with the `staging` label holds it; open PRs with `staging-queue` wait for it, lowest PR number first.

1. Check who holds it: `gh pr list --state open --label staging`.
2. If nobody does, add `staging` to your PR, wait a few seconds (the list lags behind label changes), then list again. If another PR also holds it, the higher-numbered one takes its label off and queues.
3. If someone does, add `staging-queue` to your PR and wait. Check again before each attempt; don't deploy over another PR.
4. When it's your turn, swap `staging-queue` for `staging`, deploy and check.
5. When you're done, take `staging` off and comment the result on the PR. A merged or closed PR gives up its turn, since only open PRs count.

If a PR has held staging for hours with no sign of activity, ask the user before taking it over.

## Daily discovery

A Nitro [scheduled task](https://nitro.build/docs/tasks#scheduled-tasks), [`x-posts-discover.ts`](../src/server/tasks/x-posts-discover.ts), runs at 06:00 UTC inside the web server (`scheduledTasks` in `vite.config.ts`). It calls `/api/x-posts/discover` in-process with `CRON_SECRET`, so there's no second service and no network hop. It does nothing outside production, so staging and local servers never search. The run's summary, or the error when every search fails, is in the `llm-graphs` service logs.

If a deploy is in progress at 06:00, that day's run is skipped. The MCP's `run_discovery` tool runs it by hand.

## Cost guardrails

The server uses about 250–300 MB and almost no CPU at idle: around $3–4 a month, inside Hobby's $5 of usage. Staging sleeps when idle, so it costs little beyond its checks. Under Workspace → Usage → Set Usage Limits, keep an email alert at $10 and a hard limit at $25. The hard limit covers every project in the workspace and takes them all offline when reached.

## Notes

- **The examples MCP** is at `https://aiempirically.fyi/api/mcp`, with `Authorization: Bearer $MCP_SECRET`.
- **The CDN is on, with HTML caching set to Never.** Pages are built from each reader's cookies, so they must never be cached. Built files under `/assets/` are cached and gzipped at the edge. The edge gzips only responses that carry a `Content-Length` ([#130](https://github.com/jagrat7/llm-graphs/pull/130)), which Railway's docs don't mention, and it never uses Brotli. Responses the app streams in chunks, the pages, the snapshot and `/llms.txt`, reach the browser uncompressed.
- **TLS ends at Railway's edge.** A Nitro middleware ([`forwarded-proto.ts`](../src/server/middleware/forwarded-proto.ts)) applies `X-Forwarded-Proto` to each request's URL, so links and TanStack Start's same-origin check see `https://`.
- **Requests in flight during a redeploy are cut**, and the proxy closes a request after 15 minutes, or after 5 with no data.
