import type Hls from "hls.js"

export const isHlsPlaylist = (url: string) => new URL(url).pathname.endsWith(".m3u8")

/**
 * A ref that plays an HLS playlist through hls.js, loaded on first use, or natively where the
 * browser has no Media Source Extensions (older iOS). hls.js goes first because some browsers
 * claim native HLS through `canPlayType` and then fail to play it.
 */
export function attachHls(src: string) {
  return (video: HTMLVideoElement | null) => {
    if (video == null) return () => {}
    let detached = false
    let hls: Hls | undefined
    void import("hls.js/light").then(({ default: Player }) => {
      if (detached) return
      if (!Player.isSupported()) {
        video.src = src
        return
      }
      hls = new Player()
      hls.loadSource(src)
      hls.attachMedia(video)
    })
    return () => {
      detached = true
      hls?.destroy()
    }
  }
}
