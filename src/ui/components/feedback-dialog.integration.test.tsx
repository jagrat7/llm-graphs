// @vitest-environment jsdom
import { fc, it } from "@fast-check/vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect } from "vitest"

import FeedbackDialog, { FEEDBACK_MAX_LENGTH } from "#/ui/components/feedback-dialog"
import { NEW_ISSUE_URL } from "#/ui/lib/app-meta"

type Tracked = Array<[string, Record<string, string>]>

function watchtower(tracked: Tracked): NonNullable<Window["umami"]> {
  return {
    track: (event, data) => {
      tracked.push([event, data])
      return Promise.resolve()
    },
  }
}

afterEach(() => {
  cleanup()
  delete window.umami
})

function open() {
  render(<FeedbackDialog />)
  fireEvent.click(screen.getByRole("button", { name: "Feedback" }))
}

describe("FeedbackDialog", () => {
  it.prop(
    [
      fc
        .string({ minLength: 1, maxLength: FEEDBACK_MAX_LENGTH })
        .filter((text) => text.trim().length > 0),
    ],
    { numRuns: 25 },
  )("sends what was typed to Watchtower once, trimmed", async (message) => {
    const tracked: Tracked = []
    window.umami = watchtower(tracked)
    open()

    fireEvent.change(screen.getByRole("textbox", { name: "Feedback" }), {
      target: { value: message },
    })
    fireEvent.click(screen.getByRole("button", { name: "Send" }))

    expect(await screen.findByRole("status")).toBeTruthy()
    expect(tracked).toEqual([["feedback", { message: message.trim() }]])
    cleanup()
  })

  it.prop([fc.stringMatching(/^\s*$/)], { numRuns: 10 })(
    "won't send a blank message",
    (message) => {
      window.umami = watchtower([])
      open()

      fireEvent.change(screen.getByRole("textbox", { name: "Feedback" }), {
        target: { value: message },
      })
      expect(screen.getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(true)
      cleanup()
    },
  )

  it("offers only a GitHub issue when the tracker is blocked", () => {
    open()

    expect(screen.queryByRole("textbox", { name: "Feedback" })).toBeNull()
    expect(screen.getByRole("link", { name: "Open an issue" }).getAttribute("href")).toBe(
      NEW_ISSUE_URL,
    )
  })
})
