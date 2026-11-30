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

- When asked to add example posts, get them from the user's own browser (the `ardia` skill, signed in to X) or from links the user gives you. Don't call Firecrawl or any other search API yourself: Firecrawl's free credits belong to the daily search (`/api/x-posts/discover`).
- Search X at a human pace, a few searches at a time. X suspends accounts that look automated.
- Add posts with the `llm-graphs-examples` MCP: `list_models` for the model id, then `submit_posts`, which takes up to 100 links per call for one model. Send calls one at a time, because each call rewrites the same Redis key.
- Afterwards, open anything Jev kept with `pOutput` under 0.8 and `block` what isn't a model's real output (news, tips, guides).
