## Lint & format

- `bun run lint` / `bun run lint:fix` — oxlint (type-aware)
- `bun run fmt` / `bun run fmt:check` — oxfmt
- Config: `.oxlintrc.json`, `.oxfmtrc.json`
- Custom rules: `dev/oxlint/` (`local/no-server-deep-imports`, `local/only-service-export`)
- `bun run typecheck` — tsrs, the Rust port of TypeScript that also runs type-aware lint

## Worktrees

- `scripts/setup-worktree.sh` runs on worktree creation (via `t3.json`): it symlinks the main checkout's `.env` into the worktree and runs `bun install`.
- Edit env files in the main checkout, not in a worktree — the worktree copies are symlinks.

## Design page

- `/design` (dev only: 404 in a build, and none of its code ships) shows the design system as it is: the shadcn preset, colours, type, shape, and every component in light and dark. It reads `src/ui/styles.css`, `components.json` and `src/ui/components/ui/` itself; the page lives in `src/ui/design/`.
- A new component in `src/ui/components/ui/` needs a demo, `src/ui/design/demos/<name>.demo.tsx` (the page lists components without one). A custom component worth showing gets one too, with `meta.custom`.
- After changing `components.json` or the theme, run `bun scripts/design-preset.ts` to refresh `src/ui/design/shadcn-preset.gen.json`.

## Adding examples

- When asked to add example posts, user usally means get them from the user's own browser or from links the user gives you. User will ask for Firecrawl or any other search API, if they need it
- Search X at a random human pace, a few searches at a time. X suspends accounts that look automated.
- Add posts with the `llm-graphs-examples` MCP: `list_models` for the model id, then `submit_posts`, which takes up to 100 links per call for one model. Send calls one at a time, because each call rewrites the same Redis key.

## Bombadil

- `bun run test:bombadil` builds the app, serves it on port 3100 and lets [Bombadil](https://github.com/antithesishq/bombadil) explore it at random: 5 minutes, stopping at the first violation. Set `BOMBADIL_TIME_LIMIT` to change the length; extra flags such as `--width 390 --height 844` go to Bombadil.
- Properties and actions live in `dev/bombadil/specification.ts`. Add a property there when a change adds state the view switch, link, pickers or chart must agree on.
- It runs against a build because the Vite dev server's JavaScript never runs under Bombadil. It runs with `--instrument-javascript files` because instrumenting inline scripts breaks hydration of the theme script.
- Bombadil clicks within milliseconds of a page load, so it catches hydration races. `src/ui/lib/route-hydration.ts` holds navigation until the first page's route hydrates (TanStack/router#8198); drop it once TanStack/router#8576 ships.
- On a violation, `bunx bombadil browser inspect <trace>` shows the run. Reproduce with the command it prints, on a build of the same code.
- CI (`.github/workflows/bombadil.yml`) runs it on every PR and push to `main`, with no secrets: no Redis, no Artificial Analysis. A failed run uploads its trace as the `bombadil-trace` artifact; `gh run download <run-id> -n bombadil-trace` fetches it for `inspect`.

## Staging

- Check hosting behaviour (compression, the CDN, headers, response sizes, timings) on staging, <https://llm-graphs-staging.up.railway.app>, not on production. It uses the dev Redis.
- One PR uses staging at a time. Hold the `staging` label on your PR before deploying, and queue with `staging-queue` while another PR holds it. Release it when done. The steps are in [docs/deploy.md](docs/deploy.md#taking-turns).
