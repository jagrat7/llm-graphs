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
