---
name: verify-llm-graphs
description: Launch an isolated LLM Graphs dev server (the TanStack Start web app in this repo) and prove user-facing behavior of the model comparison page — axes, model picks, settings, share links, and the snapshot API — by driving its server-rendered page and HTTP routes, capturing evidence under .verify/. Use when asked to verify, check, or demonstrate that a change works in the real app rather than in unit tests.
---

# Verify LLM Graphs

LLM Graphs is one web page (`/`, "Compare language models") that plots models from public benchmark sources on 2–3 metric axes. State lives in three places a reader controls, and the server renders all three into the first HTML:

- **URL search params:** `x`, `y`, `z` (metrics), `xSource`, `ySource`, `zSource` (benchmarks), `models` (picked entry ids), `log` (metrics on a log scale; the app writes it as JSON, `log=["cost"]`, and also reads a plain `log=cost`), `linear` (metrics kept linear when the `logScale` setting is on; same format).
- **`settings` cookie:** URI-encoded JSON `{hiddenProviders, paretoFrontier, vendorLogos, paperGrid, logScale}`, holding only the fields a reader changed.
- **`picked-models` cookie:** URI-encoded JSON array of entry ids.
- **`graph-choices` cookie:** URI-encoded JSON map of graph tab to what the reader changed on its chart, e.g. `{"coding":{"view":"quadrant","log":{"cost":true},"pareto":true}}`. Anything a tab leaves out follows `settings`. The 2D chart is client-only, so only a browser shows it.

The primary drive is therefore HTTP: request the page the way a browser's first load does and read what it renders. The chart itself (SVG scatter/bars, three.js cube), popovers, dialogs, the share menu, and anything that changes after hydration only exist in a browser.

Everything below uses the helper `scripts/llmg` (bash; needs `bun`, `curl`, `jq`, `ss`, `setsid`, plus `node`, Playwright, and Chromium for `browse`). Run it from the repo root as `.claude/skills/verify-llm-graphs/scripts/llmg` (or the same path under `.agents/skills/`). Run it with no arguments for usage.

## Launch

```bash
V=.claude/skills/verify-llm-graphs/scripts/llmg
$V up                 # or: $V up --port 3420
# LLMG_RUN=20261026-235313-1812700
# url=http://127.0.0.1:3417
# evidence=/home/.../llm-graphs/.verify/llm-graphs/20261026-235313-1812700
```

`up` picks the first free port in 3417–3437, runs `bun install` if `node_modules` is missing, and starts `vite dev` in its own process group with `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` blanked. The repo `.env` points at a dev Upstash cache, separate from production's, that every checkout and worktree shares through the `.env` symlink. With the variables blank, the server keeps its cache in memory, so a run never reads that shared cache's data or writes into it. `AA_API_KEY` still comes from `.env`, and Artificial Analysis needs it.

It returns only when ready: `/api/models/snapshot` answers with at least one entry **and** `/` renders "Compare language models". The first snapshot request fetches every upstream source live, which takes about 5s and up to 180s on a slow network. There is no seed data: the data is whatever the upstream sources serve today, so assert on structure and relations (counts, which axis says what, that a pick shows up), not on exact model names unless the step pins them itself.

Every later command needs the run id: prefix it as `LLMG_RUN=<id> $V doctor`. Shell state does not persist between tool calls. With exactly one active run, the id may be omitted.

Several runs can live side by side; each gets its own port, scratch dir (`$TMPDIR/llmg-verify-$UID/<id>/`), and evidence dir. Never drive a server you did not start with `up`. The user's own `bun run dev` on :3000 reads and writes the local Docker Redis (`compose.yaml`), and `bun run dev:shared` the shared dev Upstash cache.

## Doctor

```bash
LLMG_RUN=<id> $V doctor
```

Read-only. It checks these, and exits non-zero if any fails:

- the process group is alive
- the listener on the port belongs to that group
- `HEAD` still matches the commit the server started on. After switching commits, run `down` and `up` so the evidence names a single revision.
- the snapshot has models
- every source timestamp in `snapshot.fetchedAt` is newer than the run's start. This proves the in-memory cache. A stale stamp means the server is reading a shared cache, so stop and tear down.

A `note` line lists sources with no data this run. Run `$V log` to see why; Arena usually shows `Arena Text returned 403` from this machine. Run doctor first whenever anything looks off.

## Drive

### Page (primary)

```bash
LLMG_RUN=<id> $V page '<path?query>' --name <artifact-name> [--cookie 'name=<json>']...
```

`page` fetches the page with redirects followed, like a first browser load. It saves `<name>.request.txt`, `.headers.txt`, `.status.txt`, and `.html`, then prints and saves `<name>.facts.json`, which `scripts/page-facts.ts` reads from the HTML by ARIA label and `data-slot`:

| Fact | Read from |
| --- | --- |
| `status`, `url` | final status and path after redirects (`/` redirects to `/?x=cost&y=score`) |
| `axes.{x,y,z}.metric` / `.label` | combobox `X-axis metric` (etc.) and its hidden input value |
| `axes.*.source` | combobox `X-axis data source`; `null` when the source is fixed |
| `axes.*.via` | the "via …" benchmark name shown under the axis |
| `axes.zAddable` | the `Add Z axis` combobox is present |
| `models.count` / `.chips` / `.more` | `Models N` popover trigger; chip names in `[data-slot=model-picker-ghost]` |
| `chartAnnouncement` | the polite live region: `2D chart, two axes` or `3D chart, depth axis <Metric>` |
| `chartFrame` | `[data-chart-frame]`: always `loading` in server HTML (the chart is client-only) |
| `emptyState`, `emptyActions` | `[data-slot=empty-title]` and its buttons |
| `alerts` | `[data-slot=alert-title]` texts |

`--cookie` takes raw JSON and URI-encodes it the way the app does. Examples:

```bash
$V page '/?x=price&y=score&ySource=artificialAnalysis' --name aa-price
$V page '/' --name six --cookie 'settings={"openingModels":6}'
$V page '/' --name picks --cookie 'picked-models=["claude-opus-5","grok-4-6"]'
```

Metric keys: `score cost price speed duration tokens inputPrice outputPrice context votes dynamics`. Source keys are the snapshot's `variants` keys, such as `artificialAnalysis arena automationBench terminalBench terminalBenchScience arcPrize cursorBench frontierCode reactBench`. Entry ids come from `jq -r '.entries[].id' <evidence>/<name>.body` after an `api` snapshot fetch.

### API

```bash
LLMG_RUN=<id> $V api /api/models/snapshot --name snap [--header 'If-None-Match: "<etag>"']
LLMG_RUN=<id> $V api /api/models/diagnostics --name diag
```

`api` prints the status code and saves `<name>.request.txt`, `.headers.txt`, and `.body`.

### Browser (second resort)

Use browser automation when the HTTP drive cannot test the change or leaves gaps in the evidence. That covers anything after hydration: chart marks and tooltips, the Scatter/Bars/Quadrant view switch, log-scale toggles, Pareto and logo rendering, the picker popover and the `/` shortcut, the Settings dialog writing its cookie, the Share menu (Copy link, Download image PNG, Download data CSV), theme switching, the 3D morph, and cross-tab cookie sync.

**The user allows browser automation for this skill, but `llmg` comes first.** Cover everything the scripts can reach with `llmg page` and `llmg api`, and use the browser only for the steps marked (browser) or for a gap the scripts leave. Say which gap needed it. You don't need to ask first: this permission overrides the general "no agent-browser unless asked" rule in the repo's `CLAUDE.md`, but only for verification under this skill.

```bash
LLMG_RUN=<id> $V browse source-chart.mjs       # a file in journeys/, or a path to your own
LLMG_RUN=<id> $V browse ./my-journey.mjs --name settings-dialog [--headed] [--phone]
```

`browse` runs a journey under Node with this machine's Playwright (found from `playwright` on PATH, or `PLAYWRIGHT_ROOT`) and the system Chromium at `/usr/bin/chromium` (override with `CHROMIUM`). Each journey gets a fresh browser context with no cookies, a 1440×900 viewport (with `--phone`, a 390×844 touch phone that lays the page out and zooms the way a phone does), `baseURL` set to the run's `url`, clipboard permissions, and downloads enabled. It exits non-zero on the first failed check.

A journey is an ES module whose default export receives `{ page, context, base, step, check, cookies, saveDownload }`:

- `step(label, fn)` runs `fn`, then saves `NN-<label>.png`, `NN-<label>.aria.yml` (the page's ARIA snapshot), and a `steps.jsonl` line with the URL, the decoded app cookies, and `fn`'s return value.
- `check(ok, message)` fails the journey unless `ok` is truthy.
- `cookies()` returns `{ settings, "picked-models", "graph-choices" }`, decoded, or `null` when unset.
- `saveDownload(download)` saves a Playwright download into the journey's evidence directory.

Copy the shape of the journeys below for new ones, and save new ones in `journeys/` once they pass. Wait for `[data-chart-frame="loaded"]` before touching controls, because they stay disabled until the browser has the snapshot. When you need a handle, read it from an `.aria.yml` file rather than guessing.

[`journeys/source-chart.mjs`](journeys/source-chart.mjs) checks one score benchmark end to end: it picks it from `Y-axis data source`, plots it against task cost, hovers a point for its tooltip, reopens the link, and loads it on a phone. Name the benchmark with `SOURCE` (its `variants` key) and `LABEL` (its menu name), e.g. `SOURCE=reactBench LABEL='ReactBench 1.2' $V browse source-chart.mjs`. Run it for every new score provider. Plotted points are `.ts-chart__marks` circles and `rect[class*=chart-logo]`, and the tooltip is `.ts-chart-tooltip`. Changing source morphs the old points out, so count marks once their number holds still.

Evidence goes to `<evidence>/<journey-name>/`. A rerun in the same run gets `<journey-name>-2/` and so on, so a failed attempt's `failure.png` and `steps.jsonl` survive. Console errors and page errors go to `console.txt`, and `result.json` records pass or fail. Video recording is unavailable here: Playwright needs its own ffmpeg at `~/.cache/ms-playwright/ffmpeg-1013/` (from `playwright install ffmpeg`) and does not use the system `/usr/bin/ffmpeg`. Use the per-step screenshots.

[`journeys/bar-view.mjs`](journeys/bar-view.mjs) checks the bar view that a metric fixed per model (token price) opens on: it counts the bars, hovers one for its tooltip, flips the theme, goes to the scatter and back, downloads the share image, and loads the link on a phone, where the bars scroll sideways inside the chart while the page itself does not. Bars are `[data-ts-key^="effort-bars-0:"]` paths; their labels, logos, captions and axis title share that prefix, with `:value`, `:effort`, `:logo`, `:name:N`, `:fixed` and `:title` suffixes. Pick the metric pair with `X` and `Y`, e.g. `X=price Y=score $V browse bar-view.mjs`.

[`journeys/quadrant-view.mjs`](journeys/quadrant-view.mjs) checks the quadrant view: a `view=quadrant` link opens one point per model with the cross's words at the tips and no axis titles or ticks. It goes to the scatter and back through `Chart view`, checking the link follows, flips the theme, downloads the share image, and loads the link on a phone. Override the chart with `QUERY`. The cross is `[data-ts-key^="quadrant-0:"]`: two rules, four arrowheads and the four words, over gridlines keyed `quadrant-0:grid:`.

[`journeys/picker-fits-screen.mjs`](journeys/picker-fits-screen.mjs) checks the models popover through a resize: it opens the full list at 700px, narrows the window to 390px and widens it back with the list open, and at each size checks the page is as wide as the window, unzoomed, with the popover inside it (#201). Run it twice, plain and with `--phone`, since only a phone zooms out to fit a page that grows wider than it.

[`journeys/optimal-corner-3d.mjs`](journeys/optimal-corner-3d.mjs) checks the 3D chart's optimal corner, a faint `--success` wash with no outline or label. It lives in WebGL, so the screenshots from the Perspective and Front views, in light and dark, and the share image are the proof; the checks cover the cube being drawn, `--success` resolving in both themes, and no word on the corner. Override the cube with `QUERY` (token price needs Artificial Analysis; `x=cost&y=score&z=context` does not). `BEFORE=1` only takes the pictures, for a revision without the corner.

[`journeys/graph-choices.mjs`](journeys/graph-choices.mjs) checks that each graph tab keeps its own view, log axes and Pareto frontier in the `graph-choices` cookie: it sets all three on one tab, checks another tab keeps its own, that the first comes back after a trip to Examples and after a fresh load, that Copy link carries the view and log axes, and that a link's `view` and `linear` win over the cookie. Name the tabs with `FIRST` and `SECOND` (chip labels) and the log metric with `METRIC`. Each log toggle carries its metric as `data-metric`.

[`journeys/usage-boards.mjs`](journeys/usage-boards.mjs) checks that the Usage page's HTML holds only the boards on screen, that the others download once each when the browser is idle, and that Mentions and a chip then open with the network cut. A fresh server counts mentions in the background for a minute or so; until then Mentions is disabled and the journey fails.

[`journeys/examples-model-rows.mjs`](journeys/examples-model-rows.mjs) checks that the model rows beside the examples are buttons that add to and drop from the filter, by mouse and keyboard, and that the page links to no combination of models.

[`journeys/category-chips.mjs`](journeys/category-chips.mjs) checks the category chips on Graphs, Examples and Usage. A plain click opens a chip alone, Shift-click adds one without opening a window, and a click on an open chip (its X) closes it. On Graphs it checks that the chart follows the last chip, that the Y benchmark menu offers only the open chips' benchmarks, and that the link lists them as `category=[…]`. It also checks that picking another chip's benchmark from that menu moves the chart there without the last chip's models, and that swapping the axes keeps the chips open with none marked as the chart. Closing the last chip leaves `category=[]`, and quick plain picks show the Shift hint, which goes away after a few seconds. On Examples it checks for a section per open chip, and on Usage for a board per open chip. Chips carry `data-category`, `data-benchmarks` (their benchmark category) and `data-open`, and the chart's own chip is `aria-current="page"`.

[`journeys/phone-menu.mjs`](journeys/phone-menu.mjs) checks the menu a phone's header opens in place of the page, Settings and theme icons. The button is named after the page, as in `Graphs menu`, and opens the dialog `Menu`. It checks that every row is at least 44px, that Escape and a page both close it, that Graphs restores the last graph, that Settings, Sources and Feedback each replace the menu and hand focus back to its button, that the `Dark theme` switch and the `d` key share one theme, and that the footer keeps only Sources and the data's age. Run it with `--phone`, and with `W=320` for the narrowest screen.

[`journeys/usage-phone.mjs`](journeys/usage-phone.mjs) checks the Usage page by touch with `--phone`, upright at 390, 360 and 320px and in landscape: names show whole with their versions, the switch and the source picker share a row, the board and its toggle fit the screen, and a row opens, reads out a tapped day and closes.

[`journeys/phone-axes.mjs`](journeys/phone-axes.mjs) checks the Graphs page's controls on a phone. Below 640px the axis pickers leave the page for the dialog `Axes`, a bottom sheet the toolbar's `Axes` button opens, along with the log and Pareto switches, and `Chart view` names each icon. It checks the order on the page (toolbar, plot, search, key, Share), that every change in the sheet reaches the link while the sheet stays open and the plot shows undimmed above it, that its menus take a tap and stay on screen, and that the cube's views take the views' place. The model key's entries are toggles there, `Highlight <model name>` with `aria-pressed`: it checks that a tap holds a highlight, another moves it, a second drops it, and none removes a model. It also taps the chips quickly to check that touch never shows the Shift hint. Run it with `--phone`, and with `W=320` for the narrowest screen.

[`journeys/phone-names.mjs`](journeys/phone-names.mjs) checks that a phone can tell the plotted models apart in the scatter, quadrants, bars and cube. Names stay inside the plot and off each other, also while the cube turns; a model held in the key is always named; a tap 12px off a mark opens its card on screen; a finger dragged up the cube scrolls the page and one dragged across turns it. It reports how many models were named in each view, since a crowded plot leaves some to the key. Run it with `--phone`, with `W=320` for the narrowest screen, and with `MODELS` (comma-separated entry ids) for a crowded chart.

[`journeys/phone-keyboard.mjs`](journeys/phone-keyboard.mjs) checks that every row of the model search's suggestions can be scrolled into sight above a phone's keyboard. Desktop Chromium has no keyboard, so it moves `visualViewport` the way a Pixel 9's Chrome was measured to. Run it with `--phone`; an emulator or a real phone still has to confirm the keyboard itself.

[`journeys/phone-zoom.mjs`](journeys/phone-zoom.mjs) checks a phone's pages at Chrome's 150% and 200% zoom, which leave 275 and 206 CSS px: the chart views stop short of `Axes`, a tap on `Axes` opens its sheet, and the menu button is on screen and opens on every page. Run it with `--phone`.

The existing `dev/browser-graph-audit.js` is a separate, dev-only in-page audit (`import('/dev/browser-graph-audit.js')` in the page console) that walks every axis combination.

Stable browser handles (ARIA): `Settings` (below 640px it, Feedback and the theme are in the `<page> menu` button's dialog `Menu`), `Search models` (shortcut `/`), `Models N` (picker trigger; its popover is dialog `Models` with `Reset`, `Clear`, and one checkbox per model, named by model), `X-axis metric`, `Y-axis data source`, `Add Z axis`, `Remove Z axis and return to the 2D chart`, `Swap the X and Y axes` (below 640px these are in the `Axes` button's dialog, with the log and Pareto switches), `Chart view` (the Scatter/Bars/Quadrant icon switch in the middle of the toolbar; the link carries it as `view=`), `Log scale for <label>`, `Pareto frontier`, `Share`, `Show N more selected models`, `Switch to dark theme`, `Search providers`. Visible model chips are `[data-slot="combobox-chip"]`, and their remove buttons, `[data-slot="combobox-chip-remove"]`, have **no accessible name**. Only chips inside the `Show N more` popover have `Remove <model name>`. The chart root is `[data-chart-frame="loaded"]` once drawn.

## Evidence

Everything lands in `.verify/llm-graphs/<run-id>/`, which is gitignored and survives `down`. `down` also copies `server.log` there. Proof standards:

- Exercise the real user path: a URL a reader would open, cookies the app itself writes (same names, same JSON shape). Never call server functions directly or edit the in-memory cache.
- Capture the action and the resulting state: name artifacts per step (`before`, `after-pick`, …) so the change between them is visible, not just the final page.
- Verify side effects too. A pick persists through the `picked-models` cookie, so prove it by loading `/` with that cookie and no `models` param, not only the URL that set it.
- No mocks: upstream sources are live. When a source is down (doctor's `note`), record it and do not report journeys that need that source as verified.
- When a journey needs a browser, drive it in the browser. If the browser path fails or isn't available, report the step as unverified, along with the gap, rather than verifying a neighbouring HTTP path in its place.

## Cleanup

```bash
LLMG_RUN=<id> $V down
```

`down` kills only the process group `up` recorded (TERM, then KILL after 5s), copies the log into evidence, deletes `$TMPDIR/llmg-verify-$UID/<id>/`, and confirms the port is free. It never kills by process name, never touches other runs, and never deletes `.verify/`. After a failed attempt, still run `down` for every run id you started. To remove old proof deliberately, delete the specific `.verify/llm-graphs/<id>/` yourself.

## Features

The maintained feature map is [features/README.md](features/README.md). A proof that drives one entry point is incomplete when the map lists others for the same feature.
