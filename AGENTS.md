## Lint & format

- `bun run lint` / `bun run lint:fix` — oxlint (type-aware)
- `bun run fmt` / `bun run fmt:check` — oxfmt
- Config: `.oxlintrc.json`, `.oxfmtrc.json`
- Custom rules: `dev/oxlint/` (`local/no-server-deep-imports`, `local/only-service-export`, `local/no-unit-test-mocks`)
- `bun run typecheck` — tsrs, the Rust port of TypeScript that also runs type-aware lint

## Contracts

- `src/packages/contracts/` holds every value the server, the browser and storage must agree on: timings and intervals, TTLs and retries, Redis keys and fields, cookie and storage names, cache headers, caps and limits, routes the browser fetches, and schedules. Import them from `#/packages/contracts`; never spell one out again, in code or in a test.
- Styling, chart sizes, parser tables and a provider's own URLs and timeouts stay next to the code that uses them.

## Tests

- CI's Checks workflow (`.github/workflows/checks.yml`) runs `typecheck`, `lint`, `fmt:check` and `test` on every PR and push to `main`.
- CI's Redis check (`.github/workflows/redis-check.yml`) builds the app, loads every page for over a minute against a Redis of its own in Docker, and fails when page views cost more than one Redis command per 10 of them. `bun run build && bun run test:redis` runs it locally (needs Docker; it never touches the dev Redis). `dev/redis-check/touches-redis.ts` skips it for changes that can't reach how the server uses Redis. A new page goes in `PAGES` in `dev/redis-check/run.ts`.
- `bun run test` runs both vitest projects; `bun run test:unit` and `bun run test:integration` run one each. Tests run with blank Upstash and Neon env (`vitest.config.ts`), so they never touch the shared Redis or Neon.
- A test stays only if it is one of these:
  - **A property**, written with `@fast-check/vitest` (`it.prop`): invariants, round trips, idempotence, ordering, caps and bounds over generated inputs. Prefer a property to hand-picked examples.
  - **An integration test**, in `<module>.integration.test.ts(x)`: it goes in through a public entry point (a service, route, MCP tool or a component with its real children) and real code runs past at least one boundary, such as PGlite through `useTestDatabase()`, the in-memory cache store, a real stream or a render. Fake only the process's edge (network, clock, missing browser APIs); never `vi.mock` the repo's own modules.
  - **A regression for a real bug**, with the commit or issue it pins cited in a comment above it.
- Unit tests fake nothing: `local/no-unit-test-mocks` fails lint on any `vi.*` (mocks, spies, stubs, fake timers) or any overwrite of `globalThis`, `window`, `global` or `self` in a `*.test.ts(x)` file that isn't an `.integration.test`. A test that needs a fake network, clock or browser is an integration test.
- Don't add tests that check a fixture holds its own values, check constants, or mostly check their own mocks. Loop over a table inside one test instead of `it.each`.

## Worktrees

- `scripts/setup-worktree.sh` runs on worktree creation (via `t3.json`): it symlinks the main checkout's `.env` into the worktree and runs `bun install`.
- Edit env files in the main checkout, not in a worktree — the worktree copies are symlinks.

## Local Redis

- `bun run dev` starts the Redis in `compose.yaml` (Redis behind serverless-redis-http, which speaks Upstash's REST API, on `localhost:8079`) and overrides `.env`'s Upstash credentials with it. `bun run dev:shared` uses the shared dev Upstash from `.env`; `bun run redis:stop` stops the containers.

## Design page

- `/design` (dev only: 404 in a build, and none of its code ships) shows the design system as it is: the shadcn preset, colours, type, shape, and every component in light and dark. It reads `src/ui/styles.css`, `components.json` and `src/ui/components/ui/` itself; the page lives in `src/ui/design/`.
- A new component in `src/ui/components/ui/` needs a demo, `src/ui/design/demos/<name>.demo.tsx` (the page lists components without one). A custom component worth showing gets one too, with `meta.custom`.
- After changing `components.json` or the theme, run `bun scripts/design-preset.ts` to refresh `src/ui/design/shadcn-preset.gen.json`.

## Adding examples

- When asked to add example posts, user usally means get them from the user's own browser or from links the user gives you. User will ask for Firecrawl or any other search API, if they need it
- Search X at a random human pace, a few searches at a time. X suspends accounts that look automated.
- Add posts with the `llm-graphs-examples` MCP: `list_models` for the model id, then `submit_posts`, which takes up to 100 X or Bluesky links per call for one model. Each call adds its posts as rows in Neon, so calls never overwrite each other.
- Media links the user sends are already checked: `submit_posts` keeps them without Jev or the like minimum, so give `category` for a model that makes no media. Jev screens the daily discovery run, and `screen: true` is only for posts you found yourself. Text-only X and Bluesky posts always go through stricter screening, even for user links. They must contain the model’s actual writing, worked solution or source code. Check the current minimums in `src/packages/contracts/examples.ts`.
- A model that launched today may not be in `list_models` yet. `refresh_sources` fetches the sources now (`modelsDev` and `modelsDevListing` for the catalog, the arenas for scores) and returns the models the rebuild added.

## Pinned models

- A graph tab can always open on certain models: `pinned` in `CATEGORY_GRAPHS` (`src/ui/lib/category-graphs.ts`) is the default, and the MCP's `pin_models` overrides a tab's pins in Neon and Redis without a deploy. `list_pins` shows each tab's pins and where they come from.

## Bombadil

- `bun run test:bombadil` builds the app, serves it on port 3100 and lets [Bombadil](https://github.com/antithesishq/bombadil) explore it at random: 3 minutes, stopping at the first violation. Set `BOMBADIL_TIME_LIMIT` to change the length; extra flags such as `--width 390 --height 844` go to Bombadil.
- The examples page shows `dev/bombadil/x-posts.json`, the widest cards on production, since CI has no Redis or Neon. Refresh it when new kinds of cards appear; `X_POSTS_FIXTURE=` uses Neon instead.
- Properties and actions live in `dev/bombadil/specification.ts`. Add a property there when a change adds state the view switch, link, pickers or chart must agree on.
- It runs against a build because the Vite dev server's JavaScript never runs under Bombadil. It runs with `--instrument-javascript files` because instrumenting inline scripts breaks hydration of the theme script.
- Bombadil clicks within milliseconds of a page load, so it catches hydration races. `src/ui/lib/route-hydration.ts` holds navigation until the first page's route hydrates (TanStack/router#8198); drop it once TanStack/router#8576 ships.
- On a violation, `bunx bombadil browser inspect <trace>` shows the run. Reproduce with the command it prints, on a build of the same code.
- `BOMBADIL_MODE=fuzz` runs many short runs in parallel, each from a fresh page load, which catches more hydration races. CI fuzzes this way on PRs, pushes to `main` and nightly, for up to 3 minutes; `dev/bombadil/touches-ui.ts` skips changes that can't reach the UI and sizes the time to the rest.
- A failed CI run shows the violation in the job summary and uploads the failing traces as the `bombadil-violations` artifact: `gh run download <run-id> -n bombadil-violations`, then `inspect`. A nightly failure opens a `bombadil` issue.

## Staging

- Check hosting behaviour (compression, the CDN, headers, response sizes, timings) on staging, <https://llm-graphs-staging.up.railway.app>, not on production. It uses the dev Redis and Neon's `dev` branch.
- One PR uses staging at a time. Hold the `staging` label on your PR before deploying, and queue with `staging-queue` while another PR holds it. Release it when done. The steps are in [docs/deploy.md](docs/deploy.md#taking-turns).
