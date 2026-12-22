// Judges every example post discovery saved Jev's answers for again, by the rules in this checkout,
// and prints what became of each release's posts. Change the rules in
// src/server/services/x-posts/judge.ts or their thresholds, run it, and compare `kept` with
// `kept then`. It asks Jev nothing and writes nothing.
//
//   bun scripts/replay-examples.ts
//
// It uses DATABASE_URL from the environment.

import { XPostsService } from "../src/server/services/x-posts"

const releases = await XPostsService.replay()

for (const { model, released, daysToFirst, dropped, ...counts } of releases) {
  const first = daysToFirst == null ? "no post yet" : `first post after ${daysToFirst} day(s)`
  const why = Object.entries(dropped)
    .toSorted(([, left], [, right]) => right - left)
    .map(([drop, count]) => `${count} ${drop}`)
  console.info(`${model}, out ${released ?? "on an unknown day"}: ${first}`)
  console.info(
    `  searched ${counts.searched} times, found ${counts.found}, showing output ${counts.outputs}, kept ${counts.kept} (kept then ${counts.keptThen})`,
  )
  if (why.length > 0) console.info(`  dropped: ${why.join(", ")}`)
}
const launched = releases.filter((release) => release.released != null)
const soon = launched.filter((release) => release.daysToFirst != null && release.daysToFirst <= 3)
console.info(`${soon.length} of ${launched.length} dated releases had a post within 3 days.`)
