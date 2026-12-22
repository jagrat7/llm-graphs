# Deploying

Production is <https://aiempirically.fyi>, served by Railway: one project, `llm-graphs`, in the Virginia region, next to the Upstash Redis database in AWS `us-east-1` and the Neon project in AWS `us-east-2`.

What the server keeps in memory, in Redis and in Neon, and what each read and write costs, is in [architecture.md](architecture.md).

A push to `main` that touches a watched path deploys. Railpack runs `bun install --frozen-lockfile` and `bun run build`, which produces a Nitro `node-server` in `.output/`. The container starts `bun run start` on `PORT`, and Railway moves traffic over once `GET /api/health` answers 200. `.dockerignore` keeps local agent folders out of the build: symlinked skills there break Railpack's copy step.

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
| `DATABASE_URL`                                       | Neon's `dev` branch, the one in the local `.env`              |
| `AA_API_KEY`                                         | Same, or the Artificial Analysis source is missing            |
| `OPENROUTER_API_KEY`                                 | Same, or the Usage page has no OpenRouter boards              |
| `CRON_SECRET`                                        | Same, and unused: discovery runs only in production           |
| `MCP_SECRET`                                         | Not set, so staging has no MCP                                |
| `FIRECRAWL_API_KEY`, `TYPESAFE_API_KEY`              | Not set                                                       |
| `VITE_WATCHTOWER_WEBSITE_ID`                         | Not set, so staging doesn't count page views                  |
| `VITE_WATCHTOWER_SCRIPT_URL`                         | Optional; defaults to `https://watchtower.jr7.dev/script.js`  |

## Staging

`staging` is a second environment of the same project, for checks that need the real host: compression, the CDN, headers, response sizes and timings. Its service is at <https://llm-graphs-staging.up.railway.app>, with the same CDN settings as production, and it sleeps when idle. It reads and writes the dev Redis and Neon's `dev` branch, so nothing done there touches production's data.

**For now production uses the dev Redis too**, since its own database ran out of bandwidth on Dec 7. Until production has its own Redis again, keep `DATABASE_URL` off staging, and don't change the examples or pins from a local server on the dev Redis (`bun run dev:shared`, the MCP, scripts or discovery). A server on Neon's `dev` branch publishes its examples to the same Redis key production reads, and production would show them. `bun run dev` uses a local Docker Redis instead, so it never reaches that key.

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

## Neon

The example posts, their content, the block lists and the graph pins are kept in the Neon project `llm-graphs`, in AWS `us-east-2`, on the free plan. It has two branches: `production` for production, and `dev` for local servers and staging. The app connects over Neon's HTTP driver with the pooled connection string, so each query is one HTTPS request and there's no pool to keep open. Neon sleeps after 5 idle minutes, and pages never wake it, apart from one small read when a server starts: see [architecture.md](architecture.md#the-examples).

The schema is in [`schema.ts`](../src/server/services/db/schema.ts). After changing it, generate a migration and apply it to each branch before deploying the build that needs it:

```sh
bun run db:generate
DATABASE_URL=<the branch's pooled URL> bun run db:migrate
```

Migrate first, then deploy: until the new build is up, the old one runs on the migrated tables, so a migration only adds columns that have a default or can be null. `0003_examples_ledger` is one of those. It gives `seen_posts` and `discovery_runs` the [ledger's](architecture.md#finding-posts) columns, and discovery and the MCP's `stats`, `list_models` and `submit_posts` fail in this build on a branch without them. Posts seen before it stay seen, with no answers to judge again.

### Moving production to Neon

Production kept the examples in Redis before Neon. The switch happens once, outside 06:00 and 18:00 UTC. Between the copy and the deploy, don't submit, block or pin through the MCP: the build before Neon would save the change to Redis only, after the copy.

1. Rehearse on staging. Point `DATABASE_URL` at a fresh `dev` branch, migrate it, and run `bun scripts/redis-to-neon.ts --dry-run`, then `bun scripts/redis-to-neon.ts`, with the dev Redis in the environment. Deploy the branch to staging and check `/examples` and the MCP's `stats`.
2. Migrate the `production` branch: `DATABASE_URL=<production URL> bun run db:migrate`.
3. Copy production's Redis into it: `DATABASE_URL=<production URL> bun scripts/redis-to-neon.ts --dry-run`, with production's Redis in the environment, check the counts, then run it without `--dry-run`. It only reads Redis, and once Neon has the copy it writes nothing, so it's safe to run again. It fills `revisions` in the same transaction; until then, the app refuses to change the examples.
4. Set `DATABASE_URL` on production, then merge, which deploys. The build before Neon ignores the variable, while a build with Neon and without it shows no examples. The first server to start reads the examples from Neon once and publishes the copy every other instance starts from.

To roll back, stop submitting, blocking and pinning through the MCP, and write the examples back to Redis first: `bun scripts/neon-to-redis.ts`, check the counts, then `bun scripts/neon-to-redis.ts --write`, which replaces the pins hash too. Then deploy the build from before Neon. It loads the posts' content again itself within six hours. Changes made after the rollback stay in Redis: copy them into a fresh Neon branch before switching forward again, then delete `llm-scores:examples-view:v1` and the `changed:examples` field of `llm-scores:sources` before deploying. A fresh branch starts at revision 1, and servers keep a shared copy with a higher revision over it.

## Scheduled jobs

Two Nitro [scheduled tasks](https://nitro.build/docs/tasks#scheduled-tasks) run inside the web server (`scheduledTasks` in `vite.config.ts`):

- **[`x-posts-discover.ts`](../src/server/tasks/x-posts-discover.ts), at 06:00 UTC:** calls `/api/x-posts/discover`, then `/api/x-posts/refresh?scope=all`, which loads every kept post again.
- **[`x-posts-refresh.ts`](../src/server/tasks/x-posts-refresh.ts), at 18:00 UTC:** calls `/api/x-posts/refresh?scope=recent`, for the last week's posts and any not loaded or maybe gone.

Each calls its routes in-process with `CRON_SECRET`, so there's no second service and no network hop. Each passes the hour as `?slot=`, and the route claims that slot in Neon's `job_runs` first, so with several instances only one runs. They do nothing outside production, so staging and local servers never search. Each run's summary is in the `llm-graphs` service logs, and so is the error when a site, Jev, or every search or load fails.

If a deploy is in progress at the hour, that run is skipped. The MCP's `run_discovery` tool runs discovery by hand. Either route runs by hand with `Authorization: Bearer $CRON_SECRET` and no `slot`.

## Cost guardrails

The server uses about 250–300 MB and almost no CPU at idle: around $3–4 a month, inside Hobby's $5 of usage. Staging sleeps when idle, so it costs little beyond its checks. Under Workspace → Usage → Set Usage Limits, keep an email alert at $10 and a hard limit at $25. The hard limit covers every project in the workspace and takes them all offline when reached.

## Notes

- **The examples MCP** is at `https://aiempirically.fyi/api/mcp`, with `Authorization: Bearer $MCP_SECRET`.
- **The CDN is on, with HTML caching set to Never.** Pages are built from each reader's cookies, so they must never be cached. Built files under `/assets/` are cached and gzipped at the edge. The edge gzips only responses that carry a `Content-Length` ([#130](https://github.com/jagrat7/llm-graphs/pull/130)), which Railway's docs don't mention, and it never uses Brotli. The edge passes on the responses the app streams in chunks, the pages, the snapshot and `/llms.txt`, as they are, so the app gzips JSON, text and SVG itself ([`entry.ts`](../src/server/entry.ts)). Snapshot parts are sent `immutable`; whether the edge keeps them hasn't been checked on staging yet.
- **TLS ends at Railway's edge.** A Nitro middleware ([`forwarded-proto.ts`](../src/server/middleware/forwarded-proto.ts)) applies `X-Forwarded-Proto` to each request's URL, so links and TanStack Start's same-origin check see `https://`.
- **Requests in flight during a redeploy are cut**, and the proxy closes a request after 15 minutes, or after 5 with no data.
