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
    aggregator["Aggregator<br/>the built snapshot"]
    cache["SourceCache<br/>each source's last copy"]
    view["Examples view<br/>and its revision"]
    pins["Graph pins"]
    writers["Discovery, refresh<br/>and block lists"]
  end

  subgraph redis["Upstash Redis"]
    stamps[("llm-scores:sources<br/>stamps and change markers, about 4 KB")]
    copies[("Source copies<br/>2 to 260 KB each, 1 MB in all")]
    snapshot[("Built snapshot, gzipped<br/>about 250 KB")]
    viewCopy[("Examples view, gzipped<br/>about 160 KB")]
    pinsHash[("Graph pins<br/>one field per tab")]
  end

  subgraph neon["Neon Postgres"]
    posts[("posts<br/>each post and its content")]
    others[("blocks, seen_posts, discovery_runs,<br/>graph_pins, revisions, job_runs")]
  end

  browser -- "every page" --> aggregator
  browser -- "/examples" --> view
  aggregator -- "builds from" --> cache
  cache -- "poll, at most every 5 s while there is traffic" --> stamps
  cache -. "download, only when its stamp moved" .-> copies
  cache -- "refresh once a source's window passes" --> upstream
  aggregator -. "write or download, once per version" .-> snapshot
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

## What is kept where

| Data | In server memory | In Redis | In Neon |
| --- | --- | --- | --- |
| Each source's payload | The last copy read or fetched, in `SourceCache` | `llm-scores:source:…`, no expiry | No |
| The built snapshot | The one being served | `llm-scores:snapshot:<build id>`, gzipped, 7 days | No |
| The examples as the page shows them | The view and its revision | `llm-scores:examples-view:v1`, gzipped, with its revision | Built from `posts` and `blocks` |
| Each kept post and its content | No | No | `posts`, with `content` as jsonb |
| Block lists, seen posts, discovery runs | No | No | `blocks`, `seen_posts`, `discovery_runs` |
| Graph pins | The last pins read | `llm-scores:graph-pins:v1`, one field per tab | `graph_pins` |
| Who runs a scheduled job | No | No | `job_runs`, one row per job and hour |

## The stamps hash

`llm-scores:sources` is the one value the server polls. It has three kinds of field:

- **`<cache key>`**: when the stored copy's content was first fetched. It moves only when the content changes, so it names a version. A copy in memory is good for as long as its stamp is unchanged.
- **`<cache key>:checked`**: when a refresh last found the same content. The refresh window counts from the later of the two fields.
- **`changed:<record>`**: a marker written whenever a record kept outside the cache changes. `changed:examples` holds the examples' revision from Neon. `changed:graph-pins` moves on every pin change. An instance reads the record again only when its marker moves, so another instance's change shows within 5 seconds at no extra read.

The snapshot's version is the sources' stamps joined together, and its ETag is a hash of the build id and that version. A refresh that finds nothing new leaves both alone: no rebuild, and browsers keep getting `304`.

## The examples

Every change to the examples is one Neon transaction that also adds one to the `examples` row of `revisions`. Changes include discovery's new posts, a refresh's new counts, and a block. The server that made the change then reads the view from Neon once, keeps it, and publishes it to Redis with its revision. Every other instance sees the new revision in `changed:examples` at its next 5-second check. It downloads the copy in the background and goes on answering from memory until it has it.

- **Redis refuses a copy older than its marker**, compared and written in one step. A slow publish never replaces a newer one, and a copy rebuilt at the marker's revision repairs a lost or stale one.
- **A fresh server** reads the gzipped copy from Redis. Only when Redis has none does it read Neon, the one time a request waits on Neon. Either way it then reads Neon's revision once, in the background, so a change saved while Redis was down shows even if the server that saved it has restarted.
- **A copy older than the marker** means a publish failed after the write. The instance reads Neon in the background.
- **A marker older than the instance's revision** means its own publish failed. The instance publishes again.
- **Caps** stay in code (`shownPosts`): 24 posts per model and category, 4 per author, and the first 3 places for the best posts off X. Changing them changes no data.

### Refreshing the posts

Two Nitro tasks load the kept posts again from their sites, for new like and point counts, moved media, and posts that went:

- **06:00 UTC**: discovery, then every post.
- **18:00 UTC**: posts from the last 7 days, posts not loaded yet, and posts a site said were gone.

X answers four at a time, and the refresh stops at X's first `429`. Bluesky answers 25 posts per request. Hacker News answers up to 50 stories per Algolia request, and a story keeps the cover read when it was found. A failed load keeps the last good copy. A post is hidden only after its site says it's gone in two runs in a row. When more than 20% of one site's posts, and at least 5, look gone at once, the site is failing, not the posts, and none of them counts. The view is rebuilt only when a post's content changed or a post went.

Each task claims its run in `job_runs` by job and hour before starting. When several instances run the same schedule, only the first runs it.

## What each event costs

| Event | Redis | Neon |
| --- | --- | --- |
| A page view | None | None |
| A check, at most every 5 s while there is traffic | Read the stamps hash, about 4 KB | None |
| A server start | Every source copy and the examples copy once, up to 1.3 MB. A restart of a build that already shared this version reads its snapshot in place of the sources | None, unless Redis has no examples copy |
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
