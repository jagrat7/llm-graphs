import { RiCheckLine, RiFeedbackLine, RiGithubFill } from "@remixicon/react"
import { useActionState, useRef, useState } from "react"

import type { RefObject } from "react"

import { Button, buttonVariants } from "#/ui/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "#/ui/components/ui/dialog"
import { Textarea } from "#/ui/components/ui/textarea"
import { NEW_ISSUE_URL } from "#/ui/lib/app-meta"
import { FOOTER_LINK_CLASS } from "#/ui/lib/layout-styles"
import { feedbackDialog } from "#/ui/lib/site-dialogs"
import { cn } from "#/ui/lib/utils"

/** Umami stores an event's text in a `varchar(500)` and cuts anything longer. */
export const FEEDBACK_MAX_LENGTH = 500
const COUNTER_FROM = FEEDBACK_MAX_LENGTH - 100

/** The Watchtower (Umami) tracker the root route loads; blockers and builds without an ID leave it out. */
type Watchtower = { track(event: string, data: Record<string, string>): Promise<unknown> }

declare global {
  interface Window {
    umami?: Watchtower
  }
}

function IssueLink() {
  return (
    <a
      href={NEW_ISSUE_URL}
      target="_blank"
      rel="noreferrer"
      className={cn(
        buttonVariants({ variant: "ghost", size: "sm" }),
        "text-muted-foreground -ml-2",
      )}
    >
      <RiGithubFill aria-hidden="true" />
      Open an issue
    </a>
  )
}

function FeedbackForm({
  watchtower,
  messageRef,
}: {
  watchtower: Watchtower
  messageRef: RefObject<HTMLTextAreaElement | null>
}) {
  const [message, setMessage] = useState("")
  const [sent, send, sending] = useActionState(async (_: boolean, form: FormData) => {
    const text = form.get("message")
    if (typeof text !== "string" || !text.trim()) return false
    await watchtower.track("feedback", { message: text.trim() })
    return true
  }, false)

  if (sent) {
    return (
      <DialogDescription role="status" className="flex items-center gap-2">
        <RiCheckLine aria-hidden="true" className="text-success size-4" />
        Sent. Thank you!
      </DialogDescription>
    )
  }

  return (
    <form action={send} className="grid gap-4">
      <Textarea
        name="message"
        aria-label="Feedback"
        placeholder="What should change?"
        ref={messageRef}
        maxLength={FEEDBACK_MAX_LENGTH}
        value={message}
        onChange={(event) => setMessage(event.target.value)}
        className="min-h-28"
      />
      <DialogFooter className="flex-row items-center justify-between sm:justify-between">
        <IssueLink />
        <div className="flex items-center gap-3">
          {message.length >= COUNTER_FROM && (
            <span className="text-muted-foreground text-2xs tabular-nums">
              {message.length}/{FEEDBACK_MAX_LENGTH}
            </span>
          )}
          <Button type="submit" disabled={sending || !message.trim()}>
            Send
          </Button>
        </div>
      </DialogFooter>
    </form>
  )
}

function FeedbackBody({ messageRef }: { messageRef: RefObject<HTMLTextAreaElement | null> }) {
  const watchtower = window.umami
  if (watchtower) return <FeedbackForm watchtower={watchtower} messageRef={messageRef} />

  return (
    <>
      <DialogDescription>This browser blocks the feedback form.</DialogDescription>
      <DialogFooter className="flex-row sm:justify-start">
        <IssueLink />
      </DialogFooter>
    </>
  )
}

/**
 * Feedback without leaving the page: the message goes to Watchtower as a `feedback` event,
 * and a GitHub issue is there for anyone who wants a reply.
 */
export default function FeedbackDialog() {
  const messageRef = useRef<HTMLTextAreaElement>(null)

  return (
    <Dialog handle={feedbackDialog}>
      <DialogTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className={cn(
              FOOTER_LINK_CLASS,
              "aria-expanded:bg-foreground/12 aria-expanded:text-foreground max-sm:hidden",
            )}
          >
            <RiFeedbackLine aria-hidden="true" />
            Feedback
          </Button>
        }
      />
      {/* At the top of a phone, where the keyboard can't cover Send. */}
      <DialogContent
        // `autoFocus` would move focus before the dialog notes where to hand it back.
        initialFocus={() => messageRef.current ?? true}
        className="max-sm:top-4 max-sm:translate-y-0 sm:max-w-md"
      >
        <DialogHeader>
          <DialogTitle>Feedback</DialogTitle>
        </DialogHeader>
        <FeedbackBody messageRef={messageRef} />
      </DialogContent>
    </Dialog>
  )
}
