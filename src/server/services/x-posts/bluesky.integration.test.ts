import { fc, it } from "@fast-check/vitest"
import { expect, vi } from "vitest"

import { playlistDurationMs } from "./bluesky"

it.prop(
  [
    fc.array(fc.integer({ min: 0, max: 20_000 }), { maxLength: 8 }),
    fc.constantFrom(
      "360p/video.m3u8?session_id=s",
      "https://video.test/elsewhere/video.m3u8",
      "/root/video.m3u8",
    ),
  ],
  { numRuns: 30 },
)("reads a video's length from its first stream's segments", async (segments, stream) => {
  const playlist = "https://video.test/watch/a/playlist.m3u8"
  const playlists: Record<string, string> = {
    [playlist]: `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=895479,RESOLUTION=360x640\n${stream}\n720p/video.m3u8\n`,
    [new URL(stream, playlist).href]: [
      "#EXTM3U",
      ...segments.flatMap((ms, index) => [
        `#EXTINF:${(ms / 1000).toFixed(3)},`,
        `video${index}.ts`,
      ]),
      "#EXT-X-ENDLIST",
    ].join("\n"),
  }
  vi.stubGlobal(
    "fetch",
    async (url: string) =>
      new Response(playlists[url] ?? "", { status: url in playlists ? 200 : 404 }),
  )

  try {
    const total = segments.reduce((sum, ms) => sum + ms, 0)
    expect(await playlistDurationMs(playlist)).toBe(total > 0 ? total : null)
  } finally {
    vi.unstubAllGlobals()
  }
})
