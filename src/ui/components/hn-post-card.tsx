import { RiArrowRightUpLine, RiArrowUpLine, RiChat3Line, RiGlobalLine } from "@remixicon/react"

import type { HnPost } from "#/server/api"

import { buttonVariants } from "#/ui/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "#/ui/components/ui/dialog"
import {
  CAPTION_CLASS,
  CREDIT_LINK_CLASS,
  PLATE_CLASS,
  PLATE_TRIGGER_CLASS,
  POST_CARD_CLASS,
  POST_DIALOG_BODY_CLASS,
  POST_DIALOG_CLASS,
  POST_DIALOG_MEDIA_CLASS,
  POST_STATS_CLASS,
  PostModels,
  plateRatio,
  postedOn,
  type PostModel,
  type RatioStyle,
} from "#/ui/components/x-post-card"
import { cn } from "#/ui/lib/utils"

/** Hacker News's mark, a Y on a square, in the text colour. */
export function HnMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={cn("size-4 shrink-0", className)}>
      <path
        fill="currentColor"
        d="M0 24V0h24v24H0zM6.951 5.896l4.112 7.708v5.064h1.583v-4.972l4.148-7.799h-1.749l-2.457 4.875c-.372.745-.688 1.434-.688 1.434s-.297-.708-.651-1.434L8.831 5.896h-1.88z"
      />
    </svg>
  )
}

function host(url: string) {
  return new URL(url).hostname.replace(/^www\./, "")
}

/** A Show HN post: the site it links to on the plate, its discussion and the site in the caption. */
export function HnPostCard({
  post,
  models,
  className,
}: {
  post: HnPost
  models: ReadonlyArray<PostModel>
  className?: string
}) {
  const { cover } = post
  const style: RatioStyle = { "--ratio": plateRatio(cover) }
  const site = host(post.site)

  return (
    <figure style={style} className={cn(POST_CARD_CLASS, className)}>
      <Dialog>
        <DialogTrigger render={<button type="button" className={PLATE_TRIGGER_CLASS} />}>
          <span className={PLATE_CLASS}>
            {cover ? (
              <img
                src={cover.url}
                alt={cover.alt ?? ""}
                loading="lazy"
                referrerPolicy="no-referrer"
                className="size-full object-cover object-top"
              />
            ) : (
              <span className="text-title line-clamp-4 p-3 font-medium text-balance wrap-anywhere">
                {post.title}
              </span>
            )}
          </span>
        </DialogTrigger>
        <DialogContent className={POST_DIALOG_CLASS}>
          <DialogHeader className="p-4 lg:col-start-2">
            <DialogTitle render={<h2 />} className="text-field">
              <PostModels models={models} />
            </DialogTitle>
          </DialogHeader>
          {cover ? (
            <div className={POST_DIALOG_MEDIA_CLASS}>
              <img
                src={cover.url}
                alt={cover.alt ?? ""}
                referrerPolicy="no-referrer"
                className="block max-h-[calc(100dvh-2rem)] w-full object-contain"
                style={{ aspectRatio: `${cover.width} / ${cover.height}` }}
              />
            </div>
          ) : null}
          <div className={POST_DIALOG_BODY_CLASS}>
            <DialogDescription className="text-field text-foreground font-medium wrap-anywhere">
              {post.title}
            </DialogDescription>
            {post.text ? (
              <p className="text-field wrap-anywhere whitespace-pre-line">{post.text}</p>
            ) : null}
            <div className="text-control flex items-center gap-2">
              <HnMark className="size-8 rounded-sm text-[#ff6600]" />
              <span className="truncate font-medium">{post.author}</span>
            </div>
            <p className={POST_STATS_CLASS}>
              <time dateTime={post.postedAt}>{postedOn(post.postedAt)}</time>
              <span className="flex items-center gap-1">
                <RiArrowUpLine aria-label="Points" className="size-3" />
                {post.points.toLocaleString("en-US")}
              </span>
              <span className="flex items-center gap-1">
                <RiChat3Line aria-label="Comments" className="size-3" />
                {post.comments.toLocaleString("en-US")}
              </span>
            </p>
            <div className="flex flex-wrap gap-2">
              <a
                href={post.site}
                target="_blank"
                rel="noreferrer"
                className={buttonVariants({ variant: "outline", size: "lg" })}
              >
                <RiGlobalLine aria-hidden="true" />
                Open site
                <RiArrowRightUpLine aria-hidden="true" data-icon="inline-end" />
              </a>
              <a
                href={post.url}
                target="_blank"
                rel="noreferrer"
                className={buttonVariants({ variant: "outline", size: "lg" })}
              >
                <HnMark className="size-4" />
                Discussion
                <RiArrowRightUpLine aria-hidden="true" data-icon="inline-end" />
              </a>
            </div>
          </div>
        </DialogContent>
        <figcaption className={CAPTION_CLASS}>
          <PostModels models={models} className="text-field font-medium" />
          {cover ? (
            <p className="text-muted-foreground text-control/relaxed line-clamp-2 wrap-anywhere">
              {post.title}
            </p>
          ) : null}
          <span className="flex min-w-0 flex-wrap items-center gap-x-3">
            <a
              href={post.url}
              target="_blank"
              rel="noreferrer"
              aria-label={`${post.author}'s Show HN post on Hacker News, opens in a new tab`}
              className={CREDIT_LINK_CLASS}
            >
              <HnMark className="size-3" />
              <span className="truncate">{post.author}</span>
              <RiArrowRightUpLine aria-hidden="true" className="size-3 shrink-0" />
            </a>
            <a
              href={post.site}
              target="_blank"
              rel="noreferrer"
              aria-label={`${site}, opens in a new tab`}
              className={CREDIT_LINK_CLASS}
            >
              <RiGlobalLine aria-hidden="true" className="size-3 shrink-0" />
              <span className="truncate">{site}</span>
              <RiArrowRightUpLine aria-hidden="true" className="size-3 shrink-0" />
            </a>
          </span>
        </figcaption>
      </Dialog>
    </figure>
  )
}
