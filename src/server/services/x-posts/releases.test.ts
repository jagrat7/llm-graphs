import { fc, it } from "@fast-check/vitest"
import { expect } from "vitest"

import type { Entry } from "./releases"
import { releasesOf } from "./test-releases"

const entry = (id: string, name: string, releaseDate: string | null = "2026-12-11"): Entry => ({
  id,
  name,
  vendor: null,
  releaseDate,
  makes: null,
})

/** A model as its lab names it, what posts call it, and one word more for a further version. */
const named = fc.record({
  brand: fc.constantFrom("Claude Opus", "Claude Sonnet", "GPT", "Muse Glimmer", "Nano Banana"),
  version: fc.tuple(fc.integer({ min: 2, max: 9 }), fc.integer({ min: 0, max: 9 })),
  run: fc.subarray(["", ", high", ", xhigh", " (Reasoning)", " (default system prompt)"], {
    minLength: 1,
  }),
})
const nameOf = ({ brand, version }: { brand: string; version: [number, number] }) =>
  `${brand} ${version.join(".")}`

const filler = fc.constantFrom("", "look at this: ", "…", "私は", "#")

it.prop([fc.uniqueArray(named, { selector: nameOf, minLength: 1, maxLength: 6 })])(
  "makes one release of every way a board ran a model, called what posts call it",
  (models) => {
    const entries = models.flatMap((model, index) =>
      model.run.map((run, each) => entry(`m${index}${"-run".repeat(each)}`, nameOf(model) + run)),
    )
    const { all } = releasesOf(entries)
    expect(all.map((release) => release.says).toSorted()).toEqual(
      models.map((model) => nameOf(model).replace(/^Claude /, "")).toSorted(),
    )
    expect(all.map((release) => release.model.id).toSorted()).toEqual(
      models.map((_, index) => `m${index}`).toSorted(),
    )
  },
)

it.prop([
  fc.uniqueArray(named, { selector: nameOf, minLength: 2, maxLength: 6 }),
  fc.nat(),
  filler,
  fc.constantFrom(" ", "-"),
  fc.constantFrom("", "!", "で生成", ", wow", "."),
])(
  "takes only the other releases a post names as rivals, never the model's own runs",
  (models, chosen, before, gap, after) => {
    const entries = models.flatMap((model, index) =>
      model.run.map((run, each) => entry(`m${index}${"-run".repeat(each)}`, nameOf(model) + run)),
    )
    const releases = releasesOf(entries)
    const mentioned = models.filter((_, index) => index % 2 === chosen % 2)
    const text = mentioned
      .map((model) => before + nameOf(model).replaceAll(" ", gap).toUpperCase() + after)
      .join("\n")
    for (const own of entries) {
      const expected = mentioned
        .map((model) => `m${models.indexOf(model)}`)
        .filter((id) => own.id !== id && !own.id.startsWith(`${id}-`))
      expect(
        releases
          .rivals(text, own)
          .map((rival) => rival.id)
          .toSorted(),
      ).toEqual(expected.toSorted())
    }
  },
)

it.prop([
  fc.uniqueArray(fc.tuple(fc.integer({ min: 1, max: 30 }), fc.boolean()), {
    selector: ([length]) => length,
    minLength: 1,
  }),
])(
  "files a release's posts under its shortest id with a date, or its shortest without one",
  (entries) => {
    const models = entries.map(([length, dated]) =>
      entry("m".repeat(length), "Muse Wonder", dated ? "2026-12-11" : null),
    )
    const dated = entries.filter(([, isDated]) => isDated)
    const lengths = (dated.length > 0 ? dated : entries).map(([length]) => length)
    const [release] = releasesOf(models).all
    expect(release.model.id).toHaveLength(Math.min(...lengths))
    expect(release.entries).toEqual(models)
  },
)

// Regression: #233, "Nano Banana" in a Nano Banana 3 post took half the credit, and neither got it.
it("reads a longer version's name as that version, and the short name beside it as short for it", () => {
  const entries = ["Nano Banana", "Nano Banana 3", "Kimi K3", "Kimi K3.2 Flash", "Step 5", "Studio"]
  const releases = releasesOf(entries.map((name) => entry(name, name)))
  const named = (text: string, model: string) =>
    releases.rivals(text, entry(model, model)).map((rival) => rival.name)
  expect(named("Nano Banana 3での初生成 #NanoBanana, Nano Banana!", "Nano Banana 3")).toEqual([])
  expect(named("Kimi K3.2 Flash is out", "Nano Banana 3")).toEqual(["Kimi K3.2 Flash"])
  expect(named("in my studio, step 5 is painting", "Kimi K3")).toEqual([])
})

it.prop([named, fc.constantFrom("0910", "1214", "1216"), fc.constantFrom(" ", " (", "-")])(
  "keeps a dated build apart from the model without the date",
  (model, date, gap) => {
    const build = `${nameOf(model)}${gap}${date}${gap === " (" ? ")" : ""}`
    const releases = releasesOf([entry("model", nameOf(model)), entry("build", build)])
    expect(releases.movedTo({ id: "gone", name: build })).toEqual({ id: "build", name: build })
    if (gap === " (") return
    expect(releases.all).toHaveLength(2)
    const [undated, dated] = releases.entries
    expect(releases.rivals(`${build} made this`, undated)).toEqual([dated])
    expect(releases.rivals(`${build} made this`, dated)).toEqual([])
  },
)

it.prop([named, fc.stringMatching(/^[a-z]{3,8}-[a-z]{3,8}$/)])(
  "knows a model by the id it had while only OpenRouter listed it, once a board lists it under another",
  (model, id) => {
    const listed = { ...entry("", nameOf(model), null), listedAt: "2026-12-16" }
    const [{ id: former, name }] = releasesOf([listed]).entries
    const releases = releasesOf([entry(id, name)])
    expect(releases.movedTo({ id: former, name })).toEqual({ id, name })
    const group = { label: name, category: "coding" as const, models: [id], posts: ["1"] }
    expect(releases.onPage([group])).toMatchObject([{ id, name, formerId: former }])
  },
)
