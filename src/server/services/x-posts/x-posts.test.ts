import { expect, it } from "vitest"
import { leadMedia, parseEmbed, postId, xPostsSource, type XPostsPayload } from "./x-posts"

it("reads a post from X's embed data without its trailing media link", () => {
  const post = parseEmbed({
    id_str: "2097402355251593558",
    text: "Passed the mirror test 🧊 https://t.co/dmH0AAdk2z",
    display_text_range: [0, 24],
    created_at: "2026-09-08T19:11:04.000Z",
    favorite_count: 2905,
    user: {
      name: "Dan",
      screen_name: "DanDr1s",
      profile_image_url_https: "https://pbs.twimg.com/profile_images/1/a_normal.jpg",
    },
    mediaDetails: [
      {
        type: "animated_gif",
        media_url_https: "https://pbs.twimg.com/tweet_video_thumb/a.jpg",
        original_info: { width: 2530, height: 2506 },
        ext_alt_text: "Two cubes and their reflection",
        video_info: {
          duration_millis: 16068,
          variants: [
            { content_type: "application/x-mpegURL", url: "https://video.twimg.com/a.m3u8" },
            { content_type: "video/mp4", bitrate: 832000, url: "https://video.twimg.com/360.mp4" },
            { content_type: "video/mp4", bitrate: 2176000, url: "https://video.twimg.com/720.mp4" },
            { content_type: "video/mp4", bitrate: 10368000, url: "https://video.twimg.com/4k.mp4" },
          ],
        },
      },
    ],
  })

  expect(post).toMatchObject({
    url: "https://x.com/DanDr1s/status/2097402355251593558",
    text: "Passed the mirror test 🧊",
    author: { avatarUrl: "https://pbs.twimg.com/profile_images/1/a_bigger.jpg" },
    media: [
      {
        kind: "gif",
        width: 2530,
        height: 2506,
        alt: "Two cubes and their reflection",
        videoUrl: "https://video.twimg.com/720.mp4",
        durationMs: 16068,
      },
    ],
  })
})

const quoted = {
  id_str: "2001810875485950383",
  text: "Gemini flaunting in Tamil at Devhouse SF! https://t.co/PKuL5sT0d1",
  display_text_range: [0, 41],
  created_at: "2025-12-19T00:24:39.000Z",
  favorite_count: 14,
  user: {
    name: "Dhanush",
    screen_name: "geeky_dan",
    profile_image_url_https: "https://pbs.twimg.com/profile_images/2/b_normal.jpg",
  },
  mediaDetails: [
    {
      type: "video",
      media_url_https: "https://pbs.twimg.com/amplify_video_thumb/1/img/a.jpg",
      original_info: { width: 3840, height: 2160 },
      video_info: {
        duration_millis: 42000,
        variants: [
          { content_type: "video/mp4", bitrate: 2176000, url: "https://video.twimg.com/a.mp4" },
        ],
      },
    },
  ],
}

function quotePost(media: Array<unknown>, quotedTweet: unknown) {
  return parseEmbed({
    id_str: "2001830523711426644",
    text: "Demo below showing Gemini Live speaking Tamil: https://t.co/x",
    display_text_range: [0, 46],
    created_at: "2025-12-19T01:42:43.000Z",
    favorite_count: 70,
    user: {
      name: "Paige",
      screen_name: "DynamicWebPaige",
      profile_image_url_https: "https://pbs.twimg.com/a.jpg",
    },
    mediaDetails: media,
    quoted_tweet: quotedTweet,
  })
}

it("reads the post a quote post quotes, and leads with its media when the quote has none", () => {
  const post = quotePost([], quoted)

  expect(post.quote).toMatchObject({
    url: "https://x.com/geeky_dan/status/2001810875485950383",
    text: "Gemini flaunting in Tamil at Devhouse SF!",
    author: {
      handle: "geeky_dan",
      avatarUrl: "https://pbs.twimg.com/profile_images/2/b_bigger.jpg",
    },
    media: [{ kind: "video", videoUrl: "https://video.twimg.com/a.mp4", durationMs: 42000 }],
  })
  expect(leadMedia(post)).toEqual(post.quote?.media)
})

it("leads with a quote post's own media when it has some", () => {
  const selfie = {
    type: "photo",
    media_url_https: "https://pbs.twimg.com/media/selfie.jpg",
    original_info: { width: 1200, height: 900 },
  }
  const post = quotePost([selfie], quoted)

  expect(leadMedia(post).map((media) => media.previewUrl)).toEqual([
    "https://pbs.twimg.com/media/selfie.jpg",
  ])
})

it("keeps a post whose quoted post X can't show", () => {
  const post = quotePost([], { __typename: "TweetTombstone" })

  expect(post.quote).toBeNull()
  expect(post.text).toBe("Demo below showing Gemini Live speaking Tamil:")
})

it("only takes links to posts on x.com", () => {
  expect(postId("https://x.com/cfryant/status/2107552426148745491")).toBe("2107552426148745491")
  expect(() => postId("https://example.com/cfryant/status/2107552426148745491")).toThrow()
})

it("keeps the last copy only over a refresh that loads fewer posts and loses most", () => {
  const post = parseEmbed({
    id_str: "1",
    text: "One that loaded",
    display_text_range: [0, 15],
    created_at: "2026-09-08T19:11:04.000Z",
    favorite_count: 1,
    user: { name: "A", screen_name: "a", profile_image_url_https: "https://pbs.twimg.com/a.jpg" },
  })
  const partial: XPostsPayload = {
    groups: [],
    posts: [post],
    dropped: [
      { url: "https://x.com/a/status/2", reason: "X returned 503" },
      { url: "https://x.com/a/status/3", reason: "X returned 503" },
    ],
  }

  const full: XPostsPayload = { ...partial, posts: [post, post, post], dropped: [] }

  expect(() => xPostsSource.validatePayload?.(partial)).not.toThrow()
  expect(() => xPostsSource.validatePayload?.(partial, full)).toThrow("only 1 of 3")
  expect(() => xPostsSource.validatePayload?.(partial, partial)).not.toThrow()
  expect(() => xPostsSource.validatePayload?.(full, partial)).not.toThrow()
})
