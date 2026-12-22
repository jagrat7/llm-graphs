import { bluesky } from "./bluesky"
import { hackerNews } from "./hn-posts"
import type { Source } from "./post"
import type { Lead, Site } from "./site"
import { x } from "./x-posts"

/** Where posts come from. */
export const SITES: Record<Source, Site> = { x, bluesky, hn: hackerNews }

export const isSource = (value: string): value is Source => Object.hasOwn(SITES, value)

/** The post an X id, or a link to one on any of the sites, means, or null. */
export function leadTo(input: string): Lead | null {
  for (const site of Object.values(SITES)) {
    const lead = site.lead(input.trim())
    if (lead) return lead
  }
  return null
}
