import type { XPost } from "#/server/api"

import {
  PostModels,
  X_POST_ROW_CLASS,
  XPostCard,
  type PostModel,
} from "#/ui/components/x-post-card"
import { vendorColor } from "#/ui/lib/model-view"

import { Row, Rows, type DemoMeta } from "../demo"

export const meta: DemoMeta = {
  title: "X post card",
  components: ["dialog"],
  custom: { file: "src/ui/components/x-post-card.tsx", exports: "XPostCard, PostModels" },
}

const MARK = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12 2 22 12 12 22 2 12Z"/></svg>',
)}`

const ASTRA: PostModel = {
  displayName: "GPT-6.2 Astra",
  logoUrl: MARK,
  chartColor: vendorColor({ hue: 160, shade: 0 }),
}
const FABLE: PostModel = {
  displayName: "Claude Fable 5.2",
  logoUrl: MARK,
  chartColor: vendorColor({ hue: 25 }),
}
const UNLISTED: PostModel = {
  displayName: "A model the catalog doesn't list",
  logoUrl: null,
  chartColor: vendorColor({ hue: null }),
}

const author = {
  name: "Dan",
  handle: "DanDr1s",
  avatarUrl: "https://pbs.twimg.com/profile_images/2021291774556372992/FMt8YoVI_bigger.jpg",
}

function post(id: string, text: string, media: XPost["media"], quote: XPost | null = null): XPost {
  return {
    source: "x",
    id,
    url: `https://x.com/${author.handle}/status/${id}`,
    author,
    text,
    postedAt: "2026-09-08T19:11:04.000Z",
    likes: 2905,
    media,
    quote,
  }
}

const photo: XPost["media"][number] = {
  kind: "photo",
  previewUrl: "https://pbs.twimg.com/media/HRt4TpTbUAAM4d0.jpg",
  width: 2530,
  height: 2506,
  alt: "Two scrambled Rubik's Cubes in front of a mirror",
  videoUrl: null,
  durationMs: null,
}
const wide = { ...photo, width: 2560, height: 1440 }

const BLUESKY_DID = "did:plc:727oeq2js3j7ukz3tndao4sd"
const BLUESKY_CID = "bafkreieznjl5j72bzglkve32v5ikf4g2y4mes3jf6xmreupwwfcol3p2za"
const blueskyVideo = `https://video.bsky.app/watch/${encodeURIComponent(BLUESKY_DID)}/${BLUESKY_CID}`

function blueskyPost(id: string, text: string, media: XPost["media"]): XPost {
  return {
    ...post(id, text, media),
    source: "bluesky",
    url: `https://bsky.app/profile/theo.io/post/${id}`,
    author: {
      name: "Theo Sanderson",
      handle: "theo.io",
      avatarUrl: `https://cdn.bsky.app/img/avatar_thumbnail/plain/${BLUESKY_DID}/bafkreidjlw37ynhv2dwx6dq7v67rk6eymlxijmi7z2o7wknhetbcpshpie`,
    },
  }
}

const CARDS: Array<{ post: XPost; models: Array<PostModel> }> = [
  { post: post("1", "A photo the model made.", [photo]), models: [ASTRA] },
  {
    post: post("2", "A video opens in the viewer and plays there.", [
      { ...wide, kind: "video", durationMs: 16068 },
    ]),
    models: [FABLE],
  },
  {
    post: post("3", "A comparison names every model it shows, and a wide plate takes more room.", [
      wide,
      photo,
      photo,
    ]),
    models: [ASTRA, FABLE],
  },
  {
    post: post("4", "A GIF, from a model with no logo.", [{ ...photo, kind: "gif" }]),
    models: [UNLISTED],
  },
  { post: post("5", "A post with no media shows its text on the plate.", []), models: [FABLE] },
  {
    post: post(
      "6",
      "A quote post shows the post it quotes, whose media leads when it has none of its own.",
      [],
      post("60", "The output itself, posted by someone else.", [
        { ...wide, kind: "video", durationMs: 42000 },
      ]),
    ),
    models: [FABLE],
  },
  {
    post: post(
      "7",
      "With media of its own, the quoted post's media sits inside the quote.",
      [photo],
      post("70", "The demo this post points to.", [{ ...wide, kind: "video", durationMs: 9000 }]),
    ),
    models: [ASTRA],
  },
  {
    post: blueskyPost("3n3kgrlewxc2a", "A Bluesky post credits Bluesky; its video streams.", [
      {
        ...photo,
        kind: "video",
        previewUrl: `${blueskyVideo}/thumbnail.jpg`,
        width: 1080,
        height: 1920,
        alt: null,
        videoUrl: `${blueskyVideo}/playlist.m3u8`,
      },
    ]),
    models: [FABLE],
  },
  {
    post: blueskyPost("3n362rp4pbs2x", "Bluesky images, at its own thumbnail size.", [
      {
        ...photo,
        previewUrl:
          "https://cdn.bsky.app/img/feed_thumbnail/plain/did:plc:2ld5533celpgrbhzrqzlkaqz/bafkreietn7wnc2amqypn2nqjspqbezvygdqafyr7jhcor77cuupoz3wgjy",
        width: 972,
        height: 1459,
        alt: null,
      },
    ]),
    models: [ASTRA],
  },
]

export default function XPostCardDemo() {
  return (
    <Rows>
      <Row label="plates" className={`${X_POST_ROW_CLASS} items-start sm:[--row:7rem]`}>
        {CARDS.map((card) => (
          <XPostCard key={card.post.id} {...card} />
        ))}
      </Row>
      <Row label="models">
        <PostModels models={[FABLE]} />
        <PostModels models={[ASTRA, FABLE, UNLISTED]} />
      </Row>
    </Rows>
  )
}
