import { useMemo, type ComponentProps, type CSSProperties } from "react"

import {
  RiArrowRightUpLine,
  RiBlueskyLine,
  RiHeart3Line,
  RiPlayFill,
  RiStackLine,
  RiTwitterXLine,
} from "@remixicon/react"

import type { XPost } from "#/server/api"

import type { PickableModel } from "#/ui/lib/model-view"

import { ModelLogo } from "#/ui/components/model-logo"
import { buttonVariants } from "#/ui/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "#/ui/components/ui/dialog"
import { attachHls, isHlsPlaylist } from "#/ui/lib/hls"
import { seriesLabelColor } from "#/ui/lib/plot-labels"
import { COUNT_TEXT_CLASS } from "#/ui/lib/text-styles"
import { formatWhole } from "#/ui/lib/usage"
import { cn } from "#/ui/lib/utils"

export type PostModel = Pick<PickableModel, "displayName" | "logoUrl" | "chartColor">

type Quote = NonNullable<XPost["quote"]>
type Media = XPost["media"][number]

export const X_POST_ROW_CLASS =
  "flex flex-wrap gap-x-3 gap-y-4 [--row:8.5rem] sm:gap-y-6 sm:[--row:14rem]"

const RATIO_RANGE = [3 / 4, 2.2] as const
const TEXT_RATIO = 4 / 3
const BADGE_CLASS = cn(
  COUNT_TEXT_CLASS,
  "bg-background/85 text-foreground flex h-5 items-center gap-1 rounded-sm px-1.5 text-2xs backdrop-blur-sm",
)

const TALLEST_PLATE_REM = 14 * 1.5
const X_IMAGE_BOXES = [
  ["360x360", 360],
  ["small", 680],
  ["900x900", 900],
  ["medium", 1200],
] as const

const SITES = {
  x: { name: "X", Icon: RiTwitterXLine },
  bluesky: { name: "Bluesky", Icon: RiBlueskyLine },
}

function siteOf(post: Pick<XPost, "url">) {
  return post.url.startsWith("https://bsky.app/") ? SITES.bluesky : SITES.x
}

/** A plate's width over its height: a cover's own, kept from getting too tall or too wide. */
export function plateRatio(cover: { width: number; height: number } | null | undefined) {
  if (!cover) return TEXT_RATIO
  return Math.min(RATIO_RANGE[1], Math.max(RATIO_RANGE[0], cover.width / cover.height))
}

const onXCdn = (url: string) => url.startsWith("https://pbs.twimg.com/")

export type RatioStyle = CSSProperties & { "--ratio": number }

export const POST_CARD_CLASS =
  "bg-card ring-foreground/10 has-[button:hover]:ring-foreground/30 relative flex min-w-0 grow-(--ratio) basis-[calc(var(--ratio)*var(--row))] flex-col shadow-sheet rounded-lg ring-1 transition-shadow max-sm:basis-full sm:max-w-[calc(var(--ratio)*var(--row)*1.5)]"
export const PLATE_TRIGGER_CLASS =
  "focus-visible:after:outline-ring block w-full cursor-pointer text-left after:absolute after:-inset-px after:rounded-lg focus-visible:outline-none! focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-solid"
export const PLATE_CLASS =
  "bg-muted border-foreground/10 relative block aspect-(--ratio) w-full overflow-hidden rounded-t-lg border-b"
/** On a phone a tall plate stops at half the screen and shows its whole image inside that. */
export const PLATE_MEDIA_CLASS = "max-sm:max-h-[50svh]"
export const PLATE_IMAGE_CLASS = "size-full object-cover object-top max-sm:object-contain"
export const POST_DIALOG_CLASS =
  "flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-y-auto overscroll-contain p-0 sm:max-w-xl lg:grid lg:max-w-6xl lg:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-[auto_minmax(0,1fr)] lg:overflow-hidden"
/** On touch the close button stays put while the post scrolls under it. */
export const POST_DIALOG_HEADER_CLASS =
  "p-4 pointer-coarse:max-lg:sticky pointer-coarse:max-lg:top-0 pointer-coarse:max-lg:z-10 pointer-coarse:max-lg:-mb-px pointer-coarse:max-lg:border-b pointer-coarse:max-lg:bg-popover"
/** Media fits the open post whole; on touch, whole below the header that stays over it, so a
    video's controls are on screen on a phone held sideways. */
export const POST_DIALOG_FIT_CLASS =
  "block max-h-[calc(100dvh-2rem)] w-full object-contain pointer-coarse:max-lg:max-h-[calc(100dvh-4rem-var(--title-line-height)-2px)]"
export const POST_DIALOG_MEDIA_CLASS =
  "border-border bg-muted flex shrink-0 flex-col gap-px max-lg:border-y lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:justify-center-safe lg:overflow-y-auto lg:border-r"
export const POST_DIALOG_BODY_CLASS =
  "flex flex-col gap-4 p-4 lg:col-start-2 lg:overflow-y-auto lg:pt-0"
export const CAPTION_CLASS = "@container flex min-w-0 grow flex-col gap-1 px-2.5 pt-2 pb-2.5"
/** A finger-high link on a phone. `CREDIT_ROW_CLASS` lets it reach into the caption's padding. */
export const CREDIT_LINK_CLASS =
  "text-muted-foreground hover:text-foreground text-2xs max-sm:text-control max-sm:min-h-control-sm relative flex min-h-5 max-w-full items-center gap-1 self-start rounded-sm max-sm:[&_svg]:size-3.5"
export const CREDIT_ROW_CLASS = "max-sm:-mb-2.5"
export const POST_STATS_CLASS = cn(
  COUNT_TEXT_CLASS,
  "text-muted-foreground text-control flex items-center gap-3",
)

/** X serves an image scaled to fit a named box, in the format the URL asks for. WebP comes out
    about a third smaller than the JPEG at the same size. Bluesky's preview is already a WebP
    thumbnail, so it serves as every box. */
function imageInBox(previewUrl: string, box: (typeof X_IMAGE_BOXES)[number][0]) {
  if (!onXCdn(previewUrl)) return previewUrl
  return `${previewUrl.slice(0, previewUrl.lastIndexOf("."))}?format=webp&name=${box}`
}

function fullImageUrl(previewUrl: string) {
  if (onXCdn(previewUrl)) return `${previewUrl}?name=orig`
  return previewUrl.replace("/img/feed_thumbnail/", "/img/feed_fullsize/")
}

function plateImage(cover: Media) {
  if (!onXCdn(cover.previewUrl)) return { src: cover.previewUrl }
  const longest = Math.max(cover.width, cover.height)
  const fits = X_IMAGE_BOXES.findIndex(([, side]) => side >= longest)
  const boxes = fits === -1 ? X_IMAGE_BOXES : X_IMAGE_BOXES.slice(0, fits + 1)
  const widest = Math.max(cover.width / cover.height, RATIO_RANGE[0])

  return {
    src: imageInBox(cover.previewUrl, "small"),
    srcSet: boxes
      .map(([name, side]) => {
        const width = Math.round(cover.width * Math.min(1, side / longest))
        return `${imageInBox(cover.previewUrl, name)} ${width}w`
      })
      .join(", "),
    sizes: `auto, (min-width: 40rem) ${(widest * TALLEST_PLATE_REM).toFixed(1)}rem, calc(100vw - 2rem)`,
  }
}

function clock(durationMs: number) {
  const seconds = Math.round(durationMs / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}

const POSTED_ON = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
})

export function postedOn(postedAt: string) {
  return POSTED_ON.format(new Date(postedAt))
}

export function PostModels({
  models,
  className,
}: {
  models: ReadonlyArray<PostModel>
  className?: string
}) {
  return (
    <span className={cn("flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5", className)}>
      {models.map((model, index) => (
        <span key={model.displayName} className="contents">
          {index > 0 ? (
            <span className={cn(COUNT_TEXT_CLASS, "text-muted-foreground text-2xs font-normal")}>
              vs
            </span>
          ) : null}
          <span className="flex min-w-0 items-center gap-1.5">
            <ModelLogo logoUrl={model.logoUrl} color={model.chartColor} className="size-3.5" />
            <span
              className="min-w-0 max-sm:in-[figcaption]:truncate"
              style={{ color: seriesLabelColor(model.chartColor) }}
            >
              {model.displayName}
            </span>
          </span>
        </span>
      ))}
    </span>
  )
}

/** More than three lines of the widest phone card hold: a long post's whole text is only in its preview. */
const CAPTION_CHARACTERS = 280

const captionOf = (text: string) => Array.from(text).slice(0, CAPTION_CHARACTERS).join("")

/** Two lines of a post's text, growing into whatever height the card's row leaves spare. The
    hidden copy sizes the box, so a card shows no more than two lines when it sets the row. A
    phone's card has a row to itself, so there the text is simply cut at three lines. */
export function CaptionText({ children }: { children: string }) {
  const caption = captionOf(children)
  return (
    <div className="text-muted-foreground text-control/relaxed pointer-events-none relative grow wrap-anywhere">
      <p aria-hidden="true" className="invisible line-clamp-2 max-sm:hidden">
        {caption}
      </p>
      <p className="sm:fade-overflow max-sm:line-clamp-3 sm:absolute sm:inset-0">{caption}</p>
    </div>
  )
}

function PlayBadge({ media, timed = true }: { media: Media; timed?: boolean }) {
  if (media.kind === "photo") return null
  return (
    <span className={BADGE_CLASS}>
      <RiPlayFill aria-hidden="true" className="size-3" />
      {!timed
        ? null
        : media.kind === "gif"
          ? "GIF"
          : media.durationMs
            ? clock(media.durationMs)
            : null}
    </span>
  )
}

function Video({ src, ...props }: ComponentProps<"video"> & { src: string }) {
  const ref = useMemo(() => (isHlsPlaylist(src) ? attachHls(src) : undefined), [src])
  return <video {...props} ref={ref} src={ref ? undefined : src} />
}

function Avatar({ url, className }: { url: string; className: string }) {
  return url ? (
    <img src={url} alt="" loading="lazy" className={cn("shrink-0 rounded-full", className)} />
  ) : (
    <span className={cn("bg-muted shrink-0 rounded-full", className)} />
  )
}

function PostMedia({ media, autoPlay }: { media: Media; autoPlay: boolean }) {
  const style = { aspectRatio: `${media.width} / ${media.height}` }

  if (media.videoUrl) {
    return (
      <Video
        src={media.videoUrl}
        poster={media.previewUrl}
        aria-label={media.alt ?? undefined}
        controls={media.kind === "video"}
        autoPlay={autoPlay || media.kind === "gif"}
        muted={media.kind === "gif"}
        loop={media.kind === "gif"}
        playsInline
        className={POST_DIALOG_FIT_CLASS}
        style={style}
      />
    )
  }

  return (
    <img
      src={fullImageUrl(media.previewUrl)}
      alt={media.alt ?? ""}
      className={POST_DIALOG_FIT_CLASS}
      style={style}
    />
  )
}

function QuoteAuthor({ quote }: { quote: Quote }) {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-1.5">
      <Avatar url={quote.author.avatarUrl} className="size-4" />
      <span className="truncate font-medium">{quote.author.name}</span>
      <span className="text-muted-foreground min-w-8 flex-1 truncate @max-[10rem]:hidden">
        @{quote.author.handle}
      </span>
    </span>
  )
}

const QUOTE_CLASS = "border-border flex min-w-0 flex-col gap-1.5 rounded-md border text-left"

function CardQuote({ quote, showMedia }: { quote: Quote; showMedia: boolean }) {
  const [cover] = showMedia ? quote.media : []

  return (
    <DialogTrigger
      render={
        <button
          type="button"
          className={cn(
            QUOTE_CLASS,
            "bg-muted hover:border-foreground/40 text-2xs max-sm:text-control relative cursor-pointer flex-row items-start gap-2 border-transparent p-1.5 transition-colors @max-[11rem]:flex-col",
          )}
        />
      }
    >
      {cover ? (
        <span className="relative size-12 shrink-0 overflow-hidden rounded-sm">
          <img
            src={imageInBox(cover.previewUrl, "360x360")}
            alt={cover.alt ?? ""}
            loading="lazy"
            className="size-full object-cover"
          />
          <span className="absolute bottom-0.5 left-0.5 flex">
            <PlayBadge media={cover} timed={false} />
          </span>
        </span>
      ) : null}
      <span className="@container flex min-w-0 flex-1 flex-col gap-0.5 self-stretch">
        <QuoteAuthor quote={quote} />
        <span className="text-muted-foreground line-clamp-2 wrap-anywhere">
          {captionOf(quote.text)}
        </span>
      </span>
    </DialogTrigger>
  )
}

function PreviewQuote({ quote, showMedia }: { quote: Quote; showMedia: boolean }) {
  return (
    <div className={cn(QUOTE_CLASS, "text-control overflow-hidden")}>
      <div className="flex items-center gap-2 px-3 pt-2.5">
        <QuoteAuthor quote={quote} />
        <a
          href={quote.url}
          target="_blank"
          rel="noreferrer"
          aria-label={`@${quote.author.handle}'s post on ${siteOf(quote).name}, opens in a new tab`}
          className="text-muted-foreground hover:text-foreground shrink-0 rounded-sm"
        >
          <RiArrowRightUpLine aria-hidden="true" className="size-3.5" />
        </a>
      </div>
      {quote.text ? (
        <p className="text-field px-3 wrap-anywhere whitespace-pre-line">{quote.text}</p>
      ) : null}
      {showMedia && quote.media.length > 0 ? (
        <div className="bg-muted border-border mt-1 flex flex-col gap-px border-t">
          {quote.media.map((media, index) => (
            <PostMedia key={`${index}:${media.previewUrl}`} media={media} autoPlay={false} />
          ))}
        </div>
      ) : (
        <span className="h-1" />
      )}
    </div>
  )
}

export function XPostCard({
  post,
  models,
  excerpt,
  className,
}: {
  post: XPost
  excerpt?: string
  models: ReadonlyArray<PostModel>
  className?: string
}) {
  const quote = post.quote ?? null
  const media = post.media.length > 0 ? post.media : (quote?.media ?? [])
  const quoteLeads = media !== post.media
  const [cover, ...more] = media
  const style: RatioStyle = { "--ratio": plateRatio(excerpt ? null : cover) }
  const credit = `@${post.author.handle}`
  const site = siteOf(post)

  return (
    <figure style={style} className={cn(POST_CARD_CLASS, className)}>
      <Dialog>
        <DialogTrigger render={<button type="button" className={PLATE_TRIGGER_CLASS} />}>
          <span
            className={cn(
              PLATE_CLASS,
              excerpt || !cover
                ? "flex aspect-auto min-h-(--row) items-center p-4"
                : PLATE_MEDIA_CLASS,
            )}
          >
            {excerpt ? (
              <span className="text-field/relaxed wrap-anywhere">“{excerpt}”</span>
            ) : cover ? (
              <img
                {...plateImage(cover)}
                alt={cover.alt ?? ""}
                loading="lazy"
                className={PLATE_IMAGE_CLASS}
              />
            ) : (
              <span className="text-field/relaxed line-clamp-8 wrap-anywhere whitespace-pre-wrap">
                {post.text}
              </span>
            )}
            <span className={cn("absolute bottom-1.5 left-1.5 flex gap-1", excerpt && "hidden")}>
              {cover ? <PlayBadge media={cover} /> : null}
              {more.length > 0 ? (
                <span className={BADGE_CLASS}>
                  <RiStackLine aria-hidden="true" className="size-3" />
                  {media.length}
                </span>
              ) : null}
            </span>
          </span>
        </DialogTrigger>
        <DialogContent
          className={
            cover
              ? POST_DIALOG_CLASS
              : "max-h-[calc(100dvh-2rem)] overflow-y-auto p-0 sm:max-w-xl pointer-coarse:max-lg:flex pointer-coarse:max-lg:flex-col"
          }
        >
          <DialogHeader className={cn(POST_DIALOG_HEADER_CLASS, cover && "lg:col-start-2")}>
            <DialogTitle render={<h2 />} className="text-field">
              <PostModels models={models} />
            </DialogTitle>
          </DialogHeader>
          {media.length > 0 ? (
            <div className={POST_DIALOG_MEDIA_CLASS}>
              {media.map((item, index) => (
                <PostMedia
                  key={`${index}:${item.previewUrl}`}
                  media={item}
                  autoPlay={index === 0}
                />
              ))}
            </div>
          ) : null}
          <div className={cover ? POST_DIALOG_BODY_CLASS : "flex min-w-0 flex-col gap-4 p-4 pt-0"}>
            <DialogDescription className="text-field text-foreground wrap-anywhere whitespace-pre-wrap">
              {post.text}
            </DialogDescription>
            {quote ? <PreviewQuote quote={quote} showMedia={!quoteLeads} /> : null}
            <div className="text-control flex items-center gap-2">
              <Avatar url={post.author.avatarUrl} className="size-8" />
              <span className="flex min-w-0 flex-col">
                <span className="truncate font-medium">{post.author.name}</span>
                <span className="text-muted-foreground truncate">{credit}</span>
              </span>
            </div>
            <p className={POST_STATS_CLASS}>
              <time dateTime={post.postedAt}>{postedOn(post.postedAt)}</time>
              <span className="flex items-center gap-1">
                <RiHeart3Line aria-label="Likes" className="size-3" />
                {formatWhole(post.likes)}
              </span>
            </p>
            <a
              href={post.url}
              target="_blank"
              rel="noreferrer"
              className={cn(buttonVariants({ variant: "outline", size: "lg" }), "self-start")}
            >
              <site.Icon aria-hidden="true" />
              Open post
              <RiArrowRightUpLine aria-hidden="true" data-icon="inline-end" />
            </a>
          </div>
        </DialogContent>
        <figcaption className={CAPTION_CLASS}>
          <PostModels models={models} className="text-field font-medium" />
          {cover ? <CaptionText>{post.text}</CaptionText> : null}
          {quote ? <CardQuote quote={quote} showMedia={!quoteLeads} /> : null}
          <a
            href={post.url}
            target="_blank"
            rel="noreferrer"
            aria-label={`${credit} on ${site.name}, opens in a new tab`}
            className={cn(CREDIT_LINK_CLASS, CREDIT_ROW_CLASS)}
          >
            <site.Icon aria-hidden="true" className="size-3 shrink-0" />
            <span className="truncate">{credit}</span>
            <RiArrowRightUpLine aria-hidden="true" className="size-3 shrink-0" />
          </a>
        </figcaption>
      </Dialog>
    </figure>
  )
}
