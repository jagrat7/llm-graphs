/** jsdom has no Cookie Store API, so tests stand in a map that fires the same change events. */
export class FakeCookieStore extends EventTarget {
  cookies = new Map<string, string>()

  async set({ name, value }: { name: string; value: string }) {
    this.cookies.set(name, value)
    this.dispatchEvent(
      Object.assign(new Event("change"), { changed: [{ name, value }], deleted: [] }),
    )
  }

  async delete({ name }: { name: string }) {
    this.cookies.delete(name)
    this.dispatchEvent(Object.assign(new Event("change"), { changed: [], deleted: [{ name }] }))
  }

  /** The cookie's value as the server reads it, URL-decoded; null when there is none. */
  decoded(name: string) {
    const value = this.cookies.get(name)

    return value == null ? null : decodeURIComponent(value)
  }
}
