import { EventEmitter } from "node:events"

/**
 * The network as tests see it: X's embed data, Bluesky's AppView, Algolia's Hacker News search,
 * Jev and any site or file, answered from what a test put here. `fetch` covers the APIs and
 * files; `request` stands in for `node:https`, which `fetchPublic` reads sites with.
 */
export const network = {
  x: new Map<string, unknown>(),
  bluesky: new Map<string, unknown>(),
  handles: new Map<string, string>(),
  hn: new Map<string, unknown>(),
  sites: new Map<string, { contentType: string; body: Buffer }>(),
  jev: (_body: unknown): unknown => {
    throw new Error("Jev isn't expected here")
  },
  requested: new Array<string>(),
  reset() {
    for (const map of [this.x, this.bluesky, this.handles, this.hn, this.sites]) map.clear()
    this.requested.length = 0
  },
}

/** X's embed data for a post with one video, as `cdn.syndication.twimg.com` answers it. */
export function xEmbed(
  id: string,
  { handle = "maker", text = "", likes = 2, width = 1280, height = 720, preview = "" } = {},
) {
  return {
    id_str: id,
    text,
    display_text_range: [0, Array.from(text).length],
    created_at: "2026-11-20T00:00:00.000Z",
    favorite_count: likes,
    user: {
      name: "Maker",
      screen_name: handle,
      profile_image_url_https: "https://pbs.twimg.com/a.jpg",
    },
    mediaDetails: [
      {
        type: "video",
        media_url_https: preview || `https://pbs.twimg.com/media/${id}.jpg`,
        original_info: { width, height },
        video_info: {
          variants: [{ content_type: "video/mp4", url: `https://video.twimg.com/${id}.mp4` }],
        },
      },
    ],
  }
}

/** A Bluesky post view with one image, as the AppView answers it. */
export function blueskyView(
  did: string,
  handle: string,
  rkey: string,
  {
    thumb = `https://cdn.bsky.app/img/feed_thumbnail/plain/${did}/${rkey}`,
    width = 1280,
    height = 720,
  } = {},
) {
  return {
    uri: `at://${did}/app.bsky.feed.post/${rkey}`,
    author: { did, handle },
    record: { text: "Made with it", createdAt: "2026-11-20T00:00:00.000Z" },
    indexedAt: "2026-11-20T00:00:01.000Z",
    likeCount: 20,
    embed: {
      $type: "app.bsky.embed.images#view",
      images: [{ thumb, alt: "", aspectRatio: { width, height } }],
    },
  }
}

const json = (value: unknown) => Response.json(value)
const missing = () => new Response("", { status: 404 })

/** Answers a request the way the site at its URL would. */
export async function fetch(input: string | URL | Request, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : input)
  network.requested.push(url.href)
  const params = url.searchParams

  if (url.host === "cdn.syndication.twimg.com") {
    const post = network.x.get(params.get("id") ?? "")
    return post ? json(post) : missing()
  }
  if (url.pathname === "/xrpc/app.bsky.feed.getPostThread") {
    const [actor = "", , rkey = ""] = (params.get("uri") ?? "").replace("at://", "").split("/")
    const did = network.handles.get(actor) ?? actor
    const post = network.bluesky.get(`${did}/${rkey}`)
    return post
      ? json({ thread: { $type: "app.bsky.feed.defs#threadViewPost", post } })
      : new Response("", { status: 400 })
  }
  if (url.pathname === "/xrpc/com.atproto.identity.resolveHandle") {
    const did = network.handles.get(params.get("handle") ?? "")
    return did ? json({ did }) : new Response("", { status: 400 })
  }
  if (url.host === "hn.algolia.com") {
    const id = /story_(\d+)/.exec(params.get("tags") ?? "")?.[1] ?? ""
    const hit = network.hn.get(id)
    return json({ hits: hit ? [hit] : [] })
  }
  if (url.host === "api.typesafe.ai") {
    return json(network.jev(JSON.parse(typeof init?.body === "string" ? init.body : "{}")))
  }
  const site = network.sites.get(url.href) ?? network.sites.get(url.origin + url.pathname)
  return site ? new Response(new Uint8Array(site.body)) : missing()
}

/** `node:https`'s `request`, answering from `network.sites`. */
export function request(url: URL, _options: unknown, respond: (response: EventEmitter) => void) {
  const outgoing = Object.assign(new EventEmitter(), {
    end() {
      network.requested.push(url.href)
      const site = network.sites.get(url.href)
      const response = Object.assign(new EventEmitter(), {
        statusCode: site ? 200 : 404,
        headers: { "content-type": site?.contentType ?? "text/plain" },
        destroy() {},
      })
      queueMicrotask(() => {
        respond(response)
        if (site) response.emit("data", site.body)
        response.emit("end")
      })
    },
  })
  return outgoing
}
