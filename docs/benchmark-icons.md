# Benchmark icons

Every registered benchmark has an official source mark in `SourceLogo`. Images are stored locally under `public/benchmarks`; no remote image requests are needed at runtime. Decorative icons have empty alternative text / `aria-hidden`, with the benchmark name displayed beside them.

| Benchmark              | Official asset source                                                   | Use                                                                                                                         |
| ---------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Artificial Analysis    | [Artificial Analysis](https://artificialanalysis.ai/)                   | Existing inline brand mark                                                                                                  |
| AA Speech to Text      | [Artificial Analysis](https://artificialanalysis.ai/speech-to-text)     | The Artificial Analysis mark above                                                                                          |
| DeepSWE                | [Datacurve](https://datacurve.ai/)                                      | Existing inline publisher mark                                                                                              |
| METR                   | [Site favicon](https://metr.org/assets/images/favicon/favicon.png)      | Original PNG                                                                                                                |
| Arena                  | [Site favicon](https://arena.ai/images/favicon-rebrand.svg)             | Inline column paths; retains favicon view box                                                                               |
| AutomationBench        | [Zapier press page](https://zapier.com/press)                           | Inline orange underscore from the header wordmark, using the publisher identity; benchmark favicon is a plain orange square |
| Terminal-Bench         | [Site favicon](https://www.tbench.ai/fav.png)                           | Original terminal prompt PNG                                                                                                |
| Terminal-Bench Science | [Site favicon](https://www.terminal-bench-science.ai/favicon.svg?v=7)   | Inline atom strokes, removes black background and outer padding; central circle expressed as an equivalent path             |
| ARC Prize              | [Site favicon](https://arcprize.org/media/images/favicon.png)           | Original two-square PNG; avoids the verified-results badge                                                                  |
| CursorBench            | [Cursor favicon](https://cursor.com/marketing-static/favicon-light.svg) | Inline Cursor cube path, removes app tile and crops to the existing clip bounds                                             |
| FrontierCode           | [Cognition favicon](https://cognition.com/icon.svg)                     | Inline Cognition mark paths, drops the inner-shadow filter and crops to the filter bounds; black/white theme variants       |
| ReactBench             | [Site icon](https://www.reactbench.com/icon.svg)                        | Original React-blue atom SVG; its light/dark strokes follow the browser colour scheme                                       |
| SWE-bench Verified     | [SWE-bench logo](https://www.swebench.com/img/swe-llama.svg)            | Original llama SVG                                                                                                          |
| LiveCodeBench          | [Site favicon](https://livecodebench.github.io/images/favicon.svg)      | Original blue/green SVG                                                                                                     |
| DesignArena (Image, Video, Text to speech) | [Intelligence favicon](https://www.designarena.ai/brand/intelligence-favicon.svg) | Inline even-odd path; the favicon's translate moved into the view box; its #26272B/#F5F4F2 fills as light/dark variants |
| Higgsfield Arena (Image, Video, Text) | [Site icon](https://higgsfield.ai/icon.png) | Original 192px PNG |
| Bluesky (usage mentions) | [Bluesky](https://bsky.social) butterfly (Remix Icon path) | `public/benchmarks/bluesky.svg`, in #1185FE |
| Hacker News (usage mentions) | [Hacker News](https://news.ycombinator.com) Y square | `public/benchmarks/hacker-news.svg`, in #FF6600 |
| BudgetPixel Arena | [Site icon](https://budgetpixel.com/favicon/icon.svg) | Original SVG; its tile and glyph follow the browser colour scheme |
| Vercel AI Gateway | [Vercel brand guidelines](https://vercel.com/geist/brands) | Inline triangle path; black/white theme variants |
| Big Bench Audio, Full Duplex Bench, τ-Voice | [Artificial Analysis](https://artificialanalysis.ai/speech-to-speech) | The Artificial Analysis mark above |

Colored marks keep their official colours in every state, including rest, hover, focus, and selection. Define monochrome marks with `brand: { light, dark }` in `SourceLogo`; their default rendering uses those theme variants. Provider tooltips pass `monochromeColor="inherit"` so every monochrome mark, including future additions, follows the tooltip text color automatically. Colored marks and image assets retain their brand colors. An exhaustive `Record<ProviderName, SourceMark>` makes a missing icon for a new provider a type error. All marks remain trademarks of their owners.

Verified in the collaborative browser at 1280×800 and 390×844: all eleven menu icons loaded at 12×12, light and dark themes rendered them, the images displayed their original colours at rest and when selected, and the mobile page had no horizontal overflow. The existing 115 tests, typecheck, lint, format check, and production build passed.
