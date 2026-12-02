# Examples

The Examples page (`/examples`) shows real outputs people posted on X, grouped by category beside each category's benchmark readings. Each section is capped at about two rows of posts with a faded edge and Show more. Open, Show less rides the bottom of the screen, and closing from deep inside brings the toggle up under the header with the next section right below it.

## Sub-features

- `examples-cap` caps a section that overflows and shows Show more; a section that fits has no toggle **(browser: [`examples-show-more.mjs`](../journeys/examples-show-more.mjs))**.
- `examples-readings-cap` caps a section's readings list at about three rows below the `lg` breakpoint, so a phone reaches the posts on the first screen; at `lg` and up the list stays whole in the sticky side column **(browser)**.
- `examples-pinned-toggle` keeps Show less at the bottom of the screen while a section is open **(browser)**.
- `examples-close` lands the toggle under the header when closed from deep inside, and doesn't scroll when closed near the top **(browser)**.
- `examples-keyboard` opens the section when Tab or a Find-style scroll reaches a post past the cap, and moves focus into the revealed posts when Show more is pressed from the keyboard **(browser)**.
- `examples-post-cursor` shows the pointing hand over a post's cover and badges, and over its links **(browser: [`examples-post-cursor.mjs`](../journeys/examples-post-cursor.mjs))**.
- `examples-quote-post` shows a quote post's quoted post inside it, on the card and in the preview: its author, text and media, with the quoted media leading when the post has none of its own, and the card's quote opening the preview **(browser: [`examples-quote-post.mjs`](../journeys/examples-quote-post.mjs))**.
- `examples-live-cap` drops the toggle when a model filter makes an open section fit, and brings it back when a shorter window lowers the cap **(browser)**.

## How to get to it (user POV)

- Choose `Examples` in the header, or open `/examples?category=<key>&models=<id>` from a shared link.
- Filter with `Filter by model`, or pick a model in a section's readings list.

## Driving it with llmg

Preconditions:

- `llmg up` runs with an in-memory store, so the page starts with no posts. Send post links for a model to the run's own MCP until a section overflows: `curl -X POST <url>/api/mcp -H "Authorization: Bearer $MCP_SECRET" -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"submit_posts","arguments":{"model":"<id>","posts":["<x.com status link>", ...]}}}'`. Each call screens the posts with Jev and takes about a minute for 100.

- **Everything above (browser).** Run `llmg browse examples-show-more.mjs`, `llmg browse examples-post-cursor.mjs` and, after submitting a quote post, `llmg browse examples-quote-post.mjs`. Every step checks its own result; `result.json` records pass or fail.

## Gotchas

- `MCP_SECRET` and `TYPESAFE_API_KEY` come from `.env`; without them `submit_posts` returns 401 or fails to screen.
- The browser's Find bar can't be driven, and headless `window.find` selects without scrolling, so the journey reproduces Find's scroll with `scrollIntoView` on a caption below the cap.
- The filter-and-resize step needs a model whose posts in one section are taller than 240 px but fit under the 704 px cap. With few posts it fails with "no model's posts fit between the two caps".
