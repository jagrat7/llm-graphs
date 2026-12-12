Before handing work back, run `bun run check:quick`. It runs types, lint (with this repo's rules in `dev/oxlint/`), format, the design preset, the files and symbols docs name, and only the tests your changes since `origin/main` touch. Don't run the full suite: CI does. The rules below are the ones no check catches.

- Values the server, the browser and storage must agree on (timings, TTLs, retries, Redis keys, cookie and storage names, cache headers, caps, routes the browser fetches, schedules) live in `src/packages/contracts`; import them from `#/packages/contracts`. Styling, chart sizes, parser tables and a provider's own URLs and timeouts stay beside the code that uses them.
- Prefer a property (`it.prop`) to hand-picked examples. An integration test (`*.integration.test.ts`) goes in through a public entry point and fakes only the network, clock or browser. Don't write tests that check a fixture's own values, constants or their own mocks.
- Edit env files in the main checkout: a worktree's `.env` is a symlink to it.
- Example posts come from the user's own browser or the links they give; use a search API only when asked. Search X at a human pace, a few searches at a time: X suspends accounts that look automated.
- When a change adds state that the view switch, link, pickers or chart must agree on, add a Bombadil property in `dev/bombadil/specification.ts`.
- Check hosting behaviour (compression, CDN, headers, sizes, timings) on staging, never production. One PR holds staging at a time: [docs/deploy.md](docs/deploy.md#taking-turns).
