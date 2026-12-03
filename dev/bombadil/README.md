# Bombadil

[Bombadil](https://github.com/antithesishq/bombadil) explores the comparison page at random and checks properties in every state it reaches. It clicks, types, scrolls, goes back and forward, resizes the window, follows deep links, and clicks points on the plot.

```bash
bun run test:bombadil                           # 5 minutes at 1024×768, stops at the first violation
BOMBADIL_TIME_LIMIT=20m bun run test:bombadil   # a longer run
bun run test:bombadil --width 390 --height 844  # a phone
```

`run.sh` builds the app, serves the build on port 3100 (`BOMBADIL_PORT`), and runs `bombadil browser test` against it. Bombadil needs Chrome or Chromium; point `CHROME` at it if it is not found.

## What it checks

`specification.ts` exports the properties and the actions.

| Property                                                                                      | Holds when                                                                                 |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `viewSwitchShowsTheDrawnView`                                                                 | The 2D chart's view switch has exactly one view picked, and it is the chart drawn.         |
| `viewInLinkIsPicked`                                                                          | A `view=` in the link is the view the switch shows, within a second of the link changing.  |
| `axisPickersMatchTheLink`                                                                     | The X and Y pickers show the link's metrics, within a second of the link changing.         |
| `viewSwitchIsCentred`                                                                         | From 640px up, the view switch sits in the middle of the toolbar.                          |
| `noBrokenValues`                                                                              | No `NaN`, `undefined`, `Infinity` or `[object Object]` appears on the page or in the plot. |
| `noSidewaysPageScroll`                                                                        | The page itself never scrolls sideways for more than a second.                             |
| `tooltipStaysOnScreen`                                                                        | A point's card stays inside the window.                                                    |
| `chartSettles`                                                                                | The comparison page shows a chart or a "No models" message within 15 seconds.              |
| `noUncaughtExceptions`, `noUnhandledPromiseRejections`, `noConsoleErrors`, `noHttpErrorCodes` | Bombadil's defaults. Ours drops two hydration errors; see below.                           |

A property with "within a second" lets the page catch up. The router writes the link a moment before the page redraws from it, and Bombadil can sample in between.

## Why a build, and why only files are instrumented

- **A build, not `bun run dev`.** Under Bombadil, the Vite dev server's client JavaScript never runs. The page stays as the server rendered it, with the chart's loading skeleton. A build serves a few bundled scripts and hydrates normally.
- **`--instrument-javascript files`.** By default Bombadil also rewrites inline scripts to track coverage. That changes the theme script in `<head>`, so React reports a hydration mismatch that readers never see.

## Errors it ignores

React reports a hydration it had to redo as an uncaught error, even though the page recovers. Bombadil clicks within milliseconds of a page load, so it hits two of these that are not this app's to fix:

- Following a link while the page hydrates trips TanStack Router (`Cannot read properties of undefined (reading 'routeId')` in `MatchImpl`; [TanStack/router#8198](https://github.com/TanStack/router/issues/8198)). React logs errors #520 and #422.
- Opening the Settings dialog in the first ~100ms after load gives a hydration mismatch, #418. This is likely the dialog's portal adding a node to `<body>` before React hydrates it.

`noUncaughtExceptions` in `specification.ts` drops exactly these (#418, #422, #520) and fails on any other uncaught error.

## After a violation

Bombadil prints the commands to inspect and to reproduce the run. `bunx bombadil browser inspect <trace>` opens the trace in a browser. `bunx bombadil trace <trace> --screenshots <dir>` writes each state's screenshot. Reproducing needs the same flags and a build of the same code.
