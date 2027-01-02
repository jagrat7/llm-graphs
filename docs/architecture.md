# Architecture

How data moves between the browser, the server, Redis, Neon and the sources. For hosting, see [deploy.md](deploy.md).

The server answers every page from its own memory. Neon Postgres holds the example posts, their content and the graph pins for good. Redis holds what instances share: the benchmark sources' copies, the built snapshot, a gzipped copy of the examples as the page shows them, and the stamps hash that says when any of them changed. A server downloads a value once per change, not once per request, and a page view never reaches Neon. Upstash's free tier allows 10 GB of bandwidth a month and Neon's 5 GB of transfer, so the sizes below matter.

```mermaid
flowchart LR
  browser(["Browser"])
  agent(["MCP client"])
  upstream(["Benchmark sources<br/>about 30 APIs and files"])
  sites(["X, Bluesky, Hacker News"])
  cron(["Nitro tasks<br/>06:00 and 18:00 UTC"])

  subgraph server["Server process on Railway"]
    aggregator["Aggregator<br/>the built snapshot,<br/>split into parts"]
    cache["SourceCache<br/>each source's last copy"]
    view["Examples view<br/>and its revision"]
    usage["Usage view<br/>ranked boards"]
    pins["Graph pins"]
    writers["Discovery, refresh<br/>and block lists"]
  end

  subgraph redis["Upstash Redis"]
    stamps[("llm-scores:sources<br/>stamps and change markers, about 4 KB")]
    copies[("Source copies<br/>2 to 260 KB each, 1 MB in all")]
    snapshot[("Snapshot parts, one hash per deploy<br/>index + a field per part, gzipped<br/>about 240 KB in all")]
    viewCopy[("Examples view, gzipped<br/>about 160 KB")]
    pinsHash[("Graph pins<br/>one field per tab")]
  end

  subgraph neon["Neon Postgres"]
    posts[("posts<br/>each post and its content")]
    others[("blocks, seen_posts, discovery_runs,<br/>graph_pins, revisions, job_runs")]
  end

  browser -- "every page, the index<br/>and each part once" --> aggregator
  browser -- "/examples" --> view
  browser -- "/usage" --> usage
  usage -- "reads each usage source from" --> cache
  aggregator -- "builds from" --> cache
  cache -- "poll, at most every 10 s while there is traffic" --> stamps
  cache -. "download, only when its stamp moved" .-> copies
  cache -- "refresh once a source's window passes" --> upstream
  aggregator -. "write the index and the parts that changed" .-> snapshot
  aggregator -. "download the parts, only when the index names this version" .-> snapshot
  view -. "download, only when changed:examples moved" .-> viewCopy
  pins -. "read, only when changed:graph-pins moved" .-> pinsHash

  agent -- "submit, block, pin" --> writers
  cron -- "discover, refresh" --> writers
  writers -- "search and load posts" --> sites
  writers -- "one transaction per change" --> posts
  writers --> others
  writers -. "after a change: read the view once" .-> posts
  writers -. "publish the view and its revision" .-> viewCopy
```

Solid lines happen on a schedule, on traffic or on a request. Dotted lines happen only when something changed.

The numbers and names this page gives, such as the check interval, the Redis keys, the cache headers and the schedules, live in `src/packages/contracts`, which the server and the browser both import.

## What is kept where

| Data | In server memory | In Redis | In Neon |
| --- | --- | --- | --- |
| Each source's payload | The last copy read or fetched, in `SourceCache` | `llm-scores:source:…`, no expiry | No |
| The built snapshot | The one being served, and the parts of the last 3 versions | `llm-scores:snapshot-parts:<build id>`, a hash of gzipped parts, 7 days after the last change | No |
| The examples as the page shows them | The view and its revision | `llm-scores:examples-view:v1`, gzipped, with its revision | Built from `posts` and `blocks` |
| Each kept post and its content | No | No | `posts`, with `content` as jsonb |
| Block lists, seen posts, discovery runs | No | No | `blocks`, `seen_posts`, `discovery_runs` |
| Graph pins | The last pins read | `llm-scores:graph-pins:v1`, one field per tab | `graph_pins` |
| Who runs a scheduled job | No | No | `job_runs`, one row per job and hour |

## The stamps hash

`llm-scores:sources` is the one value the server polls. It has three kinds of field:

- **`<cache key>`**: when the stored copy's content was first fetched. It moves only when the content changes, so it names a version. A copy in memory is good for as long as its stamp is unchanged.
- **`<cache key>:checked`**: when a refresh last found the same content. The refresh window counts from the later of the two fields.
- **`changed:<record>`**: a marker written whenever a record kept outside the cache changes. `changed:examples` holds the examples' revision from Neon. `changed:graph-pins` moves on every pin change. An instance reads the record again only when its marker moves, so another instance's change shows within 10 seconds at no extra read.

The snapshot's version is the sources' stamps joined together, and its ETag is a hash of the build id and that version. A refresh that finds nothing new leaves both alone: no rebuild, and browsers keep getting `304`.

## The snapshot in parts

The server splits each snapshot it builds into parts: one for the models, one for the logos and one per source's rows. A part is named by a hash of its content, so a refresh that changes one source leaves every other part's name, and every copy of it, as it was.

```mermaid
flowchart LR
  page(["Compare page"])
  subgraph server["Server"]
    index["/api/models/snapshot-index<br/>about 1 KB gzipped<br/>max-age=0, ETag"]
    parts["/api/models/snapshot-part/&lt;hash&gt;<br/>models 27 KB, logos 57 KB,<br/>each source 1 to 22 KB<br/>immutable"]
    full["/api/models/snapshot<br/>the whole snapshot, for agents"]
  end
  page -- "1. in the HTML" --> index
  page -- "2. the models, the logos<br/>and the chart's sources" --> parts
  page -. "3. the other sources,<br/>once the browser is idle" .-> parts
```

- **The index** names each part's hash and carries the sources' ages. The server puts it in the page, so the browser asks for it only on a link it follows inside the app.
- **First the chart's parts.** After hydration the browser fetches the models, the logos and the sources the chart reads: its axes' sources and, with Score off the chart, every score source, since the opening picks rank models by them. Until those are in, the server's slice or the skeleton stands in.
- **Then the rest, when idle**, so switching tabs rarely waits. Hovering a tab runs its loader, which starts that tab's parts first. The checks that grey out a tab or an axis choice wait for every part, so a source still on its way never reads as one with nothing to show.
- **A part is cached for good.** Its address never serves anything else. A visit after one source changed downloads the index and that source's part, not the whole snapshot. The logos, the largest part, change only when a lab's logo does.
- **An older index still works for a while.** The server serves the parts of its last 3 versions. A part it no longer has is a `404`, and the page reads the index again.
- `/api/models/snapshot` still serves the whole snapshot, for `/llms.txt` and agents.

Instances share parts in one Redis hash per deploy: an `index` field naming the version, and one field per part. An instance that builds a version uploads only the parts the hash lacks and drops the ones no longer named, in one step. A cold instance reads the small `index` field first and downloads the parts only when it names the version it needs.

## Usage

`/usage` ranks models by how much they are used. `UsageService` reads each source in `USAGE_SOURCES` (`src/server/services/usage/sources.ts`) through `SourceCache`, like a benchmark source, and turns its payload into boards: one source, one kind (API usage or mentions), one category or none. It matches each row to the snapshot's models by name, then by id, and it adds a combined board, the mean day by day of the daily token shares of every source that publishes them, even when only one does, so the page always opens on "All". A source that fails is left out; the others still show.

The view is built once and kept until the snapshot or a source's payload changes. The page's HTML carries an index, which names every board and holds the models, one logo per vendor and the credits, plus only the boards on screen. The browser downloads the other boards when it is first idle, so a switch to one is instant. A move to Usage from another page asks for the index and the opening board together, not one after the other.

Vercel's text export supplies token, request and spend shares in one response. The Usage page downloads all three with the Vercel text board and keeps the chosen metric in the link. Each board averages its own daily shares over up to seven published UTC days. The daily charts leave gaps for unlisted shares, which contribute zero to the ranking average. Request and spend changes require two complete weeks of reported shares for that model.

T3 Code's board is one 30-day share of turns per model, read from the Priors API, which takes it from Slopalytics. It has no daily series, so it draws no trend and stays out of the combined board. Slopalytics scales every day to the same total before publishing, so the turn counts in the feed are not volumes and the server drops them. Its queries count every finished turn, including failed and interrupted ones.

## Crawlers

`public/robots.txt` keeps crawlers off `/examples?…`. The page's filters combine into endless addresses for the same posts, and in December 2026 crawlers following them made up nine in ten requests and slowed every page. The model filters on Examples are buttons, not links, for the same reason. The bots that preview a shared link are still let in.

Crawlers that collect pages to train AI models are kept off the whole site. `robots.txt` names them, and [`training-crawlers.ts`](../src/server/middleware/training-crawlers.ts) answers them with a `403` before a page is built, because Meta's kept coming after `robots.txt` told it not to. A crawler added to one list goes in the other. Search crawlers, including the AI ones, and bots that open a page because a person asked, such as `ChatGPT-User`, are let in. Scrapers that pretend to be browsers still get through.

## The examples

Every change to the examples is one Neon transaction that also adds one to the `examples` row of `revisions`. Changes include discovery's new posts, a refresh's new counts, and a block. The server that made the change then reads the view from Neon once, keeps it, and publishes it to Redis with its revision. Every other instance sees the new revision in `changed:examples` at its next stamps check, within 10 seconds. It downloads the copy in the background and goes on answering from memory until it has it.

- **Redis refuses a copy older than its marker**, compared and written in one step. A slow publish never replaces a newer one, and a copy rebuilt at the marker's revision repairs a lost or stale one.
- **A fresh server** reads the gzipped copy from Redis. Only when Redis has none does it read Neon, the one time a request waits on Neon. Either way it then reads Neon's revision once, in the background, so a change saved while Redis was down shows even if the server that saved it has restarted.
- **A copy older than the marker** means a publish failed after the write. The instance reads Neon in the background.
- **A marker older than the instance's revision** means its own publish failed. The instance publishes again.
- **Caps** are `KEEP_PER_MODEL`, `KEEP_PER_AUTHOR` and `KEEP_OFF_X` in the contracts, applied by `shownPosts`: 24 posts per model and category, 4 per author, and the first 3 places for the best posts off X. Changing them changes no data.
- **One card per quoted video.** When a post attaches nothing and quotes another kept post for its picture or video, `shownPosts` leaves the quoting one out.

The page and its posts travel apart:

- **The index** (`api.xPosts.examples`) holds the groups, the models, one logo per vendor, and what orders each post. The Graphs page counts posts from it alone.
- **The posts** are plain JSON at `/api/x-posts/posts`, tagged by a hash of their content, so a browser asks each visit and gets a `304` until one changes. `/examples` itself carries only the posts it draws, at most `FIRST_CARDS` in each section, and the browser fetches the rest once it has hydrated. Until they arrive a filter waits only when it needs one the page didn't open with, and if they can't be fetched the page keeps the ones it has.

### Finding posts

Discovery looks for the new models people post about, not the newest ones:

1. **The releases** (`releases.ts`) are models as people talk about them, and `Releases` answers every question about which model a name, a post or an old link means. A board lists GPT-6.3 Astra three times, once for each way it ran it, and posts say "Opus 5.6" for Claude Opus 5.6. Everything below works on one release with one name, and its posts are filed under one of its entries. The entries are the snapshot's, plus those only [OpenRouter's catalog](https://openrouter.ai/api/v1/models?output_modalities=all) lists, which has most models the day they launch. `OpenRouterModels` caches it for 6 hours like any source. A model out for 90 days or less counts as new, and so does a media model with no date, as arenas give few.
2. **The ranking** is by the last 7 days' Bluesky posts that name the model, about 500 searches, 4 at a time. Names that mean other things, such as "Step 5" or "Studio", are left out.
3. **The searches** are for the 20 most mentioned, and for a speech model of each kind (text to speech, speech to speech, speech to text) that none of those 20 makes. Few posts name speech models, so by mentions alone they would never be searched for. Those with fewer than 3 kept posts, leaving out deleted ones, take turns, one a run: the most mentioned that no saved run searched for, then the one searched for longest ago. They go first, so they get X searches.

   All are searched on Bluesky and Hacker News, a month back at most. They look for a name's words in any order, and Bluesky also without the first, since people write "Astra 6.3" for GPT-6.3 Astra. X allows 15 searches a day, worded for what the model makes, and models with fewer than 3 kept posts go first. An X search that finds 5 posts or fewer is followed by one that asks the other way, by exact name or by loose words. The loose search goes first, except for models that make media, where it finds next to nothing.
4. **Jev screens** each post (`screening.ts`), and `judge` decides from its answers alone (`judge.ts`). The model it was found for shares the credit only with other releases the post names. Jev is offered the image, video and speech categories only when one of those makes that kind of media: otherwise it files a recording of a game Opus coded as a video. News and conspiracy clips about real people are a verdict of their own, `claim`. Whether a post is sexualised is a question of its own too, and anything at or over `MAX_P_SEXUALISED` is dropped: asked together with spam and gore, Jev let skin-tight outfits through. It sees a video's poster, not its other frames.
5. **The run reports each model**: posts found, posts showing its output, posts kept. When 10 or more show output and none is kept, the filters are at fault, so the run fails and logs which model.

A post keeps the model id and name it was found under. When a board later lists that model under another id, the next refresh matches the name and moves its posts there (`refilePosts`). A link made with the old id still works.

X, Bluesky and Hacker News each implement one `Site` (`site.ts`): read a link, give the ways to ask for a release, search, load a post, load kept posts again. A free site is asked every way; one with an allowance, as X is, only until a search finds enough. Discovery, the MCP's tools and the refresh use only that, so a new site is one more adapter in `sites.ts`. A search run (`discovery.ts`) and a submitted one (`library.ts`) take posts in the same way (`intake.ts`).

**The ledger** (`ledger.ts`) is what `seen_posts` and `discovery_runs` keep. Each post discovery looked at has the ruling, "kept" or why not, and what it was made from: the models asked about, Jev's answers, the post's date and whether it has a clip to play. Each run has the counts of step 5. Bump `FILTERS_VERSION` in the contracts with any change to what Jev is asked, to `judge.ts` or to its thresholds: a post turned down before then gets another look when a search finds it.

`bun scripts/replay-examples.ts` judges the whole ledger by the rules in your checkout, writes nothing, and prints for each release the days to its first kept post, the posts found, showing its output and kept, and why the rest were dropped. Run it before and after changing a rule, and before deploying it: the first run after a new `FILTERS_VERSION` forgets the older posts.

### Refreshing the posts

Two Nitro tasks load the kept posts again from their sites, for new like and point counts, moved media, and posts that went:

- **06:00 UTC**: discovery, then every post.
- **18:00 UTC**: posts from the last 7 days, posts not loaded yet, and posts a site said were gone.

X posts are read through [FxTwitter](https://docs.fxembed.com/api/introduction/), since X closed its own embed data on Dec 18, 2026. They load four at a time, and the refresh stops at the first `429`. FxTwitter sometimes can't find a post that's still up, so an X post counts as gone only when X's oEmbed refuses it too. Bluesky answers 25 posts per request. Hacker News answers up to 50 stories per Algolia request, and a story keeps the cover read when it was found. A failed load keeps the last good copy. A post is hidden only after its site says it's gone in two runs in a row. When more than 20% of one site's posts, and at least 5, look gone at once, the site is failing, not the posts, and none of them counts. The view is rebuilt only when a post's content changed or a post went.

A run fails, with the reason in the service logs, when a site or Jev fails every time it was asked, at least 5 times. The logs also list a run's errors, up to 50. Discovery offers a post again the next day when its site or Jev failed on it.

Each task claims its run in `job_runs` by job and hour before starting. When several instances run the same schedule, only the first runs it.

## What each event costs

| Event | Redis | Neon |
| --- | --- | --- |
| A page view | None | None |
| A check, at most every 10 s while there is traffic | Read the stamps hash, about 4 KB | None |
| A server start | Every source copy and the examples copy once, up to 1.3 MB. A restart of a build that already shared this version reads its index and parts in place of the sources | None, unless Redis has no examples copy |
| A source refresh that finds new content | Write the copy, then the index and the parts that changed: usually the models' part, about 35 KB, and that source's, not all 240 KB | None |
| Another instance changed the examples | Download the copy, about 160 KB | None |
| An MCP block, or an accepted post | Write the copy and its marker, about 160 KB | One transaction, then read the view, about 450 KB |
| The 06:00 refresh | As above, once | Read about 500 KB of posts, write the changed rows, read the view |
| A graph pin change | Write one field and its marker | One transaction |

## When a store can't be reached

A failed read is an error, never an empty answer.

- **Redis down:** the server keeps serving the snapshot, examples and pins it has in memory, and asks Redis again after 5 s, then 10 s, doubling up to 5 minutes. A server that starts during the outage fetches each source once from its origin. It reads the examples from Neon.
- **Neon down:** pages keep the examples they have. A server that starts reads the copy in Redis. Discovery, refreshes and blocks fail with an error and change nothing, and the next run tries again.
- **Both down:** the examples page says the examples aren't loading when there is no copy in memory. It never says there are none.
- **Redis emptied or replaced:** the first server to find no pins marker puts back the pins Neon has, once. The examples copy comes back with the next change, or from the server that still holds it.
- **Neon not copied into yet:** until `scripts/redis-to-neon.ts` has run, the `revisions` table is empty. Changes to the examples stop with an error rather than start from an empty table.
