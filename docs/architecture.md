# Architecture

How data moves between the browser, the server, Redis and the sources. For hosting, see [deploy.md](deploy.md).

The server answers every page from its own memory. Redis holds what must outlive a restart or be shared between instances, and the server downloads a value from it once per change, not once per request. Upstash's free tier allows 10 GB of bandwidth a month, so the sizes below matter.

```mermaid
flowchart LR
  browser(["Browser"])
  upstream(["Benchmark sources<br/>about 30 APIs and files"])
  posts(["X, Bluesky, Hacker News"])

  subgraph server["Server process on Railway"]
    aggregator["Aggregator<br/>the built snapshot"]
    cache["SourceCache<br/>each source's last copy<br/>and the examples payload"]
    pins["Graph pins"]
  end

  subgraph redis["Upstash Redis"]
    stamps[("llm-scores:sources<br/>stamps hash, about 4 KB")]
    copies[("Source copies<br/>2 to 260 KB each, 1 MB in all")]
    examples[("Examples payload<br/>430 KB")]
    snapshot[("Built snapshot, gzipped<br/>about 250 KB, and its version key")]
    records[("Discovered posts 116 KB<br/>and graph pins")]
  end

  browser -- "every page and /api/models/snapshot" --> aggregator
  aggregator -- "builds from" --> cache
  cache -- "poll, at most every 5 s while there is traffic" --> stamps
  cache -. "download, only when its stamp moved" .-> copies
  cache -. "download, only when its stamp moved" .-> examples
  cache -- "refresh once a source's window passes" --> upstream
  cache -. "write, only when the content changed" .-> copies
  cache -- "write the time checked, about 80 B" --> stamps
  cache -- "every 6 h, load each post" --> posts
  aggregator -. "write, only for a new version" .-> snapshot
  aggregator -. "download, only when its version key matches" .-> snapshot
  pins -. "read, only when the pins marker moved" .-> records
```

Solid lines happen on a schedule or on traffic. Dotted lines happen only when something changed.

## What is kept where

| Data | In server memory | In Redis |
| --- | --- | --- |
| Each source's payload | The last copy read or fetched, in `SourceCache` | `llm-scores:source:…`, no expiry |
| The examples payload | The last copy, in `SourceCache` | `llm-scores:x-posts:v5`, no expiry |
| The built snapshot | The one being served, in `ModelAggregatorService` | `llm-scores:snapshot:<build id>`, gzipped, 7 days |
| Graph pins | The last pins read | `llm-scores:graph-pins:v1`, one field per tab |
| Discovered posts, block lists, runs | Not kept | `llm-scores:x-posts:discovered:v1` |

## The stamps hash

`llm-scores:sources` is the one value the server polls. It has three kinds of field:

- **`<cache key>`**: when the stored copy's content was first fetched. It moves only when the content changes, so it names a version. A copy in memory is good for as long as its stamp is unchanged.
- **`<cache key>:checked`**: when a refresh last found the same content. The refresh window counts from the later of the two fields.
- **`changed:<record>`**: a marker written whenever a record kept outside the cache changes, such as `changed:graph-pins`. An instance reads the record again only when its marker moves, so another instance's change shows within 5 seconds at no extra read.

The snapshot's version is the sources' stamps joined together, and its ETag is a hash of the build id and that version. A refresh that finds nothing new leaves both alone: no rebuild, and browsers keep getting `304`.

## What each event costs

| Event | Redis commands | Bytes |
| --- | --- | --- |
| A page view | None | 0 |
| A check, at most every 5 s while there is traffic | Read the stamps hash | About 4 KB |
| A refresh that finds nothing new | Read the stamps hash, write one field, take a lock | About 4 KB |
| A refresh that finds new content | The above, then write the copy, read the snapshot's version key, and write the snapshot and its key | The copy, plus about 250 KB |
| A server start | Read every source copy and the examples payload once. A restart of a build that already shared this version reads its snapshot in place of the sources | Up to 1.5 MB |
| An MCP change to the posts or pins | Read and write that record, write its marker | Up to 230 KB for the posts |

## When Redis can't be reached

A failed read is an error, never an empty answer.

- The server keeps serving the snapshot, examples and pins it has in memory, and asks Redis again after 5 s, then 10 s, doubling up to 5 minutes.
- A server that starts during the outage fetches each source once from its origin and keeps it in memory. It doesn't fetch again until Redis answers.
- The examples page says the examples aren't loading when there is no copy in memory. It never says there are none.
- Changes to the discovered posts stop with an error. The record is read before it is written, and a failed or unreadable read never becomes a write.
