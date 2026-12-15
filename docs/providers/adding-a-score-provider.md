# Adding a score provider

For Harbor leaderboards, configure `HarborProvider` in the provider folder with the official endpoint, package, release, dataset ID and trial-count field. Its shared parser handles displayed rows, same-trial cost normalization, incomplete cost coverage and uncertainty semantics.

Implement a source in `src/server/services/providers/<provider>/`, extending `MetricProvider` and implementing `MetricSource`. Register its instance once in `providers/index.ts`. The registry supplies provider types, fetching, metadata order, diagnostics, source attribution, selectors and fixture refresh automatically.

The adapter owns these decisions:

- Parse first-party data with a strict schema; keep malformed rows in `dropped`. Use a versioned cache key when parsing or measurement meaning changes.
- Declare only published metrics. A missing observation is `null`; an unsupported metric has no reader. Never derive task cost from a token price or substitute another benchmark's cost.
- Declare native score labels, units and formats in `presentation`. Use `describe` for benchmark version, confidence intervals, scaffold, update date and preliminary status.
- Preserve model snapshots, budgets and configuration identity. Set `harness` to the evaluation setup every run shares (agent, split, step limit): it keeps effort joins apart from other harnesses but is never displayed. Set `configuration` only to what sets one run apart from the source's other runs of the model (a per-run agent, a fallback policy, a budget beside an effort word); it is shown beside the model's name, and chart curves keep it distinct. A budget with no effort word is the effort level, such as `16k`. Explicit multi-model fallbacks must also keep a compound model identity so they cannot borrow a single model’s token price. Unknown reasoning settings stay unknown; set `configurationKnown: false` when they cannot establish an exact cross-source configuration match.
- Use `scope: "model"` only for measurements independent of effort. Lending token pricing to an unspecified configuration requires every non-refused published variant to have the same nonmissing price. Speed, benchmark task cost and runtime remain configuration-dependent.
- Define benchmark-specific validity bounds in the reader. Shared validation converts negative/nonfinite measurements to unavailable and refuses a refresh with no valid observations for any declared metric. Failed refreshes retain the last good cache copy.

Add small parser fixtures and tests for schema changes, missing fields, invalid bounds and configuration identity. Run `bun run fixtures:models` to refresh full first-party snapshots, then add the new fixture to `allFixtureInputs` for the graph matrix. Fixture refresh requires AA credentials because it refreshes all sources; tests use committed data and make no upstream requests.

Run `bun dev/audit-graphs.ts` for the frozen-data report, then the regression suite and required lint/type/format/build checks. The graph matrix derives its cases from provider capabilities, so adding a score provider automatically adds its metric sets and source choices. Equivalent axis permutations share the same data joins, so the matrix checks each distinct 2D/3D metric set once; native swap interactions cover axis reordering. It checks default selections and measurement provenance rather than enumerating subsets of all models.

For rendering verification, open the shared browser preview with animation frames active. Evaluate `import('/dev/browser-graph-audit.js').then(async m => { window.__browserGraphModule = m; return m.prepareBrowserAudit() })`, then call `window.__browserGraphModule.auditGraphBatch(start, 12)` in batches until its reported total is covered. Export `browserAuditSummary()` and `browserAuditResults(start, 24)` before editing files or reloading. These development-only tools inspect mounted SVG/WebGL rendering, native axis labels, point counts and constant axes. Check representative mobile layouts, tooltips and recovery interactions separately.

When exposing a new kind of measurement, add its key to `provider.types.ts` and its URL/label definition to `ui/lib/metrics.ts`. `Model` and `metricRecord` then include it automatically; provider capability declarations control selectors and audit cases. Existing kinds of measurements need only an adapter reader.

## Monitoring benchmark activity

The footer’s **Checked** menu and `GET /api/models/benchmarks` cover every registered score source, including conversational dynamics. The daily **Benchmark activity** workflow records a report in its Actions summary. Run `bun dev/benchmark-report.ts` to read the deployed report or pass a local app origin as its first argument.

The cache saves the first observation, last result change and last batch of added model IDs alongside each accepted payload. A new cache key starts a new baseline. For an existing copy without history, its original fetch time is the earliest known observation. A successful check can confirm unchanged results. Publisher timestamps, row order, price changes and vote counts alone do not move the activity dates. A new effort or revised score changes results. A newly scored model ID also advances the model date.

- **Observing** means the source has a baseline. **Active** means a model joined within the review window.
- **Old coverage** is an early warning. More than half the scored models have known release dates and even the newest known release is older than the review window. A release date cannot tell us when a model joined the benchmark.
- After the review window without additions, **no new models** means results still changed and **inactive** means they stayed the same. Check the publisher’s leaderboard and changelog for a newer version before retiring a source.
- **Overdue** means the last successful check is more than two refresh windows old. **Unavailable** means the cache has no copy. Check the server’s refresh logs for a rejected version, schema change or network failure. The app keeps serving any last good results.

The review window is set by `BENCHMARK_REVIEW_MS` in the freshness contracts. No status automatically removes a benchmark.

### Following new editions

CursorBench, Terminal-Bench, FrontierCode and ReactBench check their publishers on refresh. Each adapter reads only its own publisher’s release format. Terminal-Bench also checks the advertised dataset against Harbor. A compatible release starts under observation. It needs at least five scored models, at least half the incumbent’s model count and a later observation adding a model absent from the incumbent. A major change or dropped rows sends the candidate for adapter review. Failed validation leaves the last good copy available. Zapier’s 1.5 reliability score needs a separate adapter from its 1.0 workflow completion archive.

A promotion stores the outgoing normalized rows alongside the new payload in the same cache write. Shared snapshots carry a separate part for each edition. The original source id keeps its original meaning. Later editions use ids like `cursorBench@4.2`. The picker lists previous editions separately and new graphs follow the active edition. Keep the family cache key stable across compatible refreshes. Export the history before replacing a family’s adapter or clearing that key.

### Maintenance PRs

The GitHub workflow publishes the daily report with read-only permissions. The project's scheduled T3 coding task runs the [maintenance procedure](benchmark-maintenance.md) against the deployed app. It needs a running T3 environment with repository access. The app and Actions never receive a GitHub write token. A merge is required to change adapters or remove or restore a benchmark.
