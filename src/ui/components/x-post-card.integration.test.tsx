// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, expect, it } from "vitest"

import { XPostCard } from "./x-post-card"

afterEach(cleanup)

it("opens the full text of a post without media and links back to the original", async () => {
  const text = "An answer in verse\n    The gulls depart at dawn.\n".repeat(8)
  const url = "https://x.com/poet/status/2059000000000000012"
  render(
    <XPostCard
      models={[{ displayName: "Writer", chartColor: "#22aacc", logoUrl: null }]}
      post={{
        id: "2059000000000000012",
        url,
        text,
        media: [],
        source: "x",
        author: { handle: "poet", name: "Poet", avatarUrl: "https://example.org/avatar.png" },
        likes: 241,
        postedAt: "2026-11-20T00:00:00Z",
      }}
    />,
  )
  fireEvent.click(screen.getByRole("button"))
  const dialog = await screen.findByRole("dialog")
  expect(dialog.textContent).toContain(text)
  expect(
    within(dialog)
      .getByRole("link", { name: /Open post/ })
      .getAttribute("href"),
  ).toBe(url)
})

it("leads with a writing excerpt and opens the original screenshot and caption", async () => {
  const excerpt = "She unfolded the timetable and drew a line through Tuesday."
  const previewUrl = "https://pbs.twimg.com/media/writing.jpg"
  const text = "I asked Writer for a story."
  render(
    <XPostCard
      models={[{ displayName: "Writer", chartColor: "#22aacc", logoUrl: null }]}
      excerpt={excerpt}
      post={{
        id: "2059000000000000013",
        url: "https://x.com/poet/status/2059000000000000013",
        text,
        media: [
          {
            kind: "photo",
            previewUrl,
            alt: "Original passage",
            width: 800,
            height: 1400,
            videoUrl: null,
            durationMs: null,
          },
        ],
        source: "x",
        author: { handle: "poet", name: "Poet", avatarUrl: "https://example.org/avatar.png" },
        likes: 31,
        postedAt: "2026-11-20T00:00:00Z",
      }}
    />,
  )
  fireEvent.click(screen.getByRole("button", { name: /She unfolded/ }))
  const dialog = await screen.findByRole("dialog")
  expect(dialog.textContent).toContain(text)
  expect(within(dialog).getByRole("img", { name: "Original passage" }).getAttribute("src")).toBe(
    `${previewUrl}?name=orig`,
  )
})
