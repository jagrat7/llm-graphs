# Contributing

## Running locally

Requires [Bun](https://bun.sh/) and Docker.

```bash
bun install
cp .env.example .env
bun run dev   # http://localhost:3000
```

`bun run dev` starts a Redis in Docker (`compose.yaml`) and points the server at it, over [serverless-redis-http](https://github.com/hiett/serverless-redis-http), which speaks Upstash's REST API. Every worktree shares that one Redis, and its data survives restarts. `bun run redis:stop` stops it. `bun run dev:shared` uses the Upstash credentials in `.env` instead, and `docker compose down -v` empties the local Redis.

Environment variables, all optional:

| Variable                                             | Purpose                                                                                                             |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `AA_API_KEY`                                         | [Artificial Analysis API](https://artificialanalysis.ai/documentation) key. Without it, that source is unavailable. |
| `OPENROUTER_API_KEY`                                 | [OpenRouter](https://openrouter.ai/settings/keys) key. Without it, the Usage page has no OpenRouter boards.        |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Shares the source cache across server instances. Without them, each server caches in memory. `bun run dev` overrides them with the local Docker Redis. |
| `VITE_WATCHTOWER_WEBSITE_ID`                         | Watchtower website ID, read at build time. Without it, no page-view tracker loads.                                  |
| `VITE_WATCHTOWER_SCRIPT_URL`                         | Watchtower tracker script, read at build time. Defaults to `https://watchtower.jr7.dev/script.js`.                  |

Sources are fetched on the server, cached, and refreshed in the background once stale. A failed refresh keeps the last good copy. [architecture.md](architecture.md) shows where each piece of data is kept.

## Development

| Command                   | What it runs                                                                        |
| ------------------------- | ----------------------------------------------------------------------------------- |
| `bun run check`           | Everything CI's Checks workflow runs, in order                                      |
| `bun run check:quick`     | The same, but only the tests your changes since `origin/main` touch                |
| `bun run test`            | Vitest. Tests use committed fixtures and make no upstream requests.                 |
| `bun run typecheck`       | tsrs, the Rust port of TypeScript                                                   |
| `bun run lint`            | oxlint (type-aware), with custom rules in `dev/oxlint/`                             |
| `bun run fmt`             | oxfmt                                                                               |
| `bun run build`           | Production build: a Nitro Node server, deployed on Railway ([deploy.md](deploy.md)) |
| `bun run start`           | Runs the production build on `PORT` (default 3000), as Railway does                 |
| `bun run test:load-time`  | Opens every page of the production build in Chrome and fails if one takes over 1.5 s |
| `bun run fixtures:models` | Refreshes the first-party data snapshots used by tests (needs `AA_API_KEY`)         |

The load time check times each page twice: alone on an ordinary connection, and with 15 other readers opening it, since the server builds one page at a time. CI runs it on every PR and on `main`. [`run.ts`](../dev/load-time/run.ts) says what counts as loaded.

Code layout:

- `src/server/services/providers/`: one adapter per source, registered in `index.ts`
- `src/server/services/model-aggregator/`: joins sources into one model snapshot
- `src/server/api/`: server functions the UI calls
- `src/ui/`: routes, chart components, and chart logic

To add a benchmark, see [Adding a score provider](adding-a-score-provider.md).

## Further reading

- [PRODUCT.md](PRODUCT.md): who it's for and the design principles
- [CONTEXT.md](../CONTEXT.md): domain terms such as score, task cost, and token price
