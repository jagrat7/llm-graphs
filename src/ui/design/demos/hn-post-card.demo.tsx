import type { HnPost } from "#/server/api"

import { HnMark, HnPostCard } from "#/ui/components/hn-post-card"
import { X_POST_ROW_CLASS, type PostModel } from "#/ui/components/x-post-card"
import { vendorColor } from "#/ui/lib/model-view"

import { Row, Rows, type DemoMeta } from "../demo"

export const meta: DemoMeta = {
  title: "Hacker News post card",
  components: ["dialog"],
  custom: { file: "src/ui/components/hn-post-card.tsx", exports: "HnPostCard, HnMark" },
}

const MARK = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12 2 22 12 12 22 2 12Z"/></svg>',
)}`

const OPUS: PostModel = {
  displayName: "Claude Opus 5.5",
  logoUrl: MARK,
  chartColor: vendorColor({ hue: 25 }),
}

function post(id: string, title: string, site: string, cover: HnPost["cover"]): HnPost {
  return {
    source: "hn",
    id: `hn:${id}`,
    url: `https://news.ycombinator.com/item?id=${id}`,
    site,
    title,
    text: "Over a few sessions I had it build every one of these.\n\nThe prompts are in the repo.",
    author: "tkgally",
    postedAt: "2026-10-18T04:04:58.000Z",
    points: 392,
    comments: 114,
    cover,
  }
}

const CARDS: Array<HnPost> = [
  post("1", "Giving Opus 5.5 a simulated paint canvas", "https://stillwet.art/", {
    url: "https://stillwet.art/img/card/site-96b2089fdb25.jpg",
    width: 1200,
    height: 630,
    alt: "A painting of a meadow before a town",
  }),
  post(
    "2",
    "A site without a preview image shows its title on the plate",
    "https://tkgally.github.io/500-clocks/",
    null,
  ),
  post(
    "3",
    "Opus 5.5 made a fully featured Figma clone in 3 hours / 8 prompts, and a long title wraps",
    "https://www.mana.space/home/rZfbotNWAXegQypmpkzaAPFC6Mp1/Apps/Figma%20Next%20Launch",
    null,
  ),
]

export default function HnPostCardDemo() {
  return (
    <Rows>
      <Row label="plates" className={`${X_POST_ROW_CLASS} items-start sm:[--row:7rem]`}>
        {CARDS.map((card) => (
          <HnPostCard key={card.id} post={card} models={[OPUS]} />
        ))}
      </Row>
      <Row label="mark">
        <HnMark className="size-3" />
        <HnMark className="size-8 rounded-sm text-[#ff6600]" />
      </Row>
    </Rows>
  )
}
