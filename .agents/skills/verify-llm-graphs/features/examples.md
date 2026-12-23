# Examples

The Examples page (`/examples`) shows real outputs people posted on X and Bluesky, grouped by category beside each category's benchmark readings. Each section is capped at about two rows of posts with a faded edge and Show more. Open, Show less rides the bottom of the screen, and closing from deep inside brings the toggle up under the header with the next section right below it.

## Sub-features

- `examples-cap` caps a section that overflows and shows Show more; a section that fits has no toggle **(browser: [`examples-show-more.mjs`](../journeys/examples-show-more.mjs))**.
- `examples-first-posts` puts only the posts it draws in the HTML and fetches the rest after, with filters working before they arrive and when they never do **(browser: [`examples-first-posts.mjs`](../journeys/examples-first-posts.mjs))**.
- `examples-readings-hidden` hides a section's benchmark readings below the `sm` breakpoint, so a phone goes straight from the heading to the posts; from `sm` up the list shows, in the sticky side column at `lg` **(browser)**.
- `examples-pinned-toggle` keeps Show less at the bottom of the screen while a section is open **(browser)**.
- `examples-close` lands the toggle under the header when closed from deep inside, and doesn't scroll when closed near the top **(browser)**.
- `examples-keyboard` opens the section when Tab or a Find-style scroll reaches a post past the cap, and moves focus into the revealed posts when Show more is pressed from the keyboard **(browser)**.
- `examples-post-cursor` shows the pointing hand over a post's cover and badges, and over its links **(browser: [`examples-post-cursor.mjs`](../journeys/examples-post-cursor.mjs))**.
- `examples-quote-post` shows a quote post's quoted post inside it, on the card and in the preview: its author, text and media, with the quoted media leading when the post has none of its own, and the card's quote opening the preview **(browser: [`examples-quote-post.mjs`](../journeys/examples-quote-post.mjs))**.
- `examples-long-post` shows an X post's whole text in the preview, however long, scrolling inside it, while the card keeps its size **(browser: [`examples-long-post.mjs`](../journeys/examples-long-post.mjs))**.
- `examples-bluesky` credits a Bluesky post to Bluesky and links to it, streams its HLS video in the preview through hls.js, and opens its photos at full size **(browser: [`examples-bluesky.mjs`](../journeys/examples-bluesky.mjs))**.
- `examples-sort` orders each category's posts newest first, or most liked from the `Sort posts` menu beside the filter, mixing every model's posts; the link keeps it as `sort=liked` through a reload, a tab change and Clear, and on a phone the menu drops its icon but keeps its words, on the filter's row **(browser: [`examples-sort.mjs`](../journeys/examples-sort.mjs), with the fixture)**.
- `examples-preview-centered` centres a post's media in the preview's media column on wide screens, so a wide video sits in the middle rather than at the top, while media taller than the column still starts at the top and scrolls **(browser: [`examples-preview-centered.mjs`](../journeys/examples-preview-centered.mjs), with the fixture)**.
- `examples-phone` gives each post its own row below `sm`, with media no taller than half the screen, and keeps the preview's close button and a whole video on screen, upright or sideways **(browser: [`examples-phone.mjs`](../journeys/examples-phone.mjs), with `--phone`)**.
- `examples-live-cap` drops the toggle when a model filter makes an open section fit, and brings it back when a shorter window lowers the cap **(browser)**.

## How to get to it (user POV)

- Choose `Examples` in the header, or open `/examples?category=<key>&models=<id>` from a shared link.
- Filter with `Filter by model`, or pick a model in a section's readings list.

## Driving it with llmg

Preconditions:

- `llmg up` runs with an in-memory store, so the page starts with no posts. Send post links for a model to the run's own MCP until a section overflows: `curl -X POST <url>/api/mcp -H "Authorization: Bearer $MCP_SECRET" -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"submit_posts","arguments":{"model":"<id>","from":"user","posts":["<x.com status link or bsky.app post link>", ...]}}}'`. Or start with `X_POSTS_FIXTURE=dev/bombadil/x-posts.json llmg up`, which shows the fixture's X and Bluesky posts with no MCP or Jev. `from` is required: `"user"` keeps links the user sent without Jev or the like minimum (add `"category"` for a model that makes no media), and `"agent"` has Jev screen posts you found yourself and skips those under the like minimum. A call takes about a minute for 100 posts.

- **Everything above (browser).** Run `llmg browse examples-show-more.mjs`, `llmg browse examples-sort.mjs` (fixture only), `llmg browse examples-post-cursor.mjs` and, after submitting a quote post, `llmg browse examples-quote-post.mjs`. `llmg browse examples-preview-centered.mjs` (fixture; `POST=` a many-photo post checks the overflow) and `llmg browse examples-bluesky.mjs` need the fixture or submitted Bluesky posts. Every step checks its own result; `result.json` records pass or fail.

## Gotchas

- `MCP_SECRET` and `TYPESAFE_API_KEY` come from `.env`. Without `MCP_SECRET`, `submit_posts` returns 401; without `TYPESAFE_API_KEY`, a `from: "agent"` call fails to screen.
- The browser's Find bar can't be driven, and headless `window.find` selects without scrolling, so the journey reproduces Find's scroll with `scrollIntoView` on a caption below the cap.
- The filter-and-resize step needs a model whose posts in one section are taller than 240 px but fit under the 704 px cap. With few posts it fails with "no model's posts fit between the two caps".
