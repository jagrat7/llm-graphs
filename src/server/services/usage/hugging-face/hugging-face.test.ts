import { fc, it } from "@fast-check/vitest"
import { describe, expect } from "vitest"

import {
  GENERATIVE_PIPELINES,
  HUGGING_FACE_PIPELINES,
  HuggingFaceUsage,
  isGenerative,
  parseRepos,
  type HuggingFacePayload,
} from "./hugging-face"
import { baseModelsOf, mergeRepos, type BaseModel, type HuggingFaceRepo } from "./merge"

const OWNERS = ["lab", "Comfy-Org", "unsloth", "mlx-community", "other"]
const SLUGS = ["m1", "m2", "m3", "m1-gguf", "m2-4bit", "m3-onnx", "m1-awq"]
const RELATIONS = ["quantized", "finetune", "adapter", "merge", null]

const repoId = fc
  .tuple(fc.constantFrom(...OWNERS), fc.constantFrom(...SLUGS))
  .map((p) => p.join("/"))

const repos = fc
  .uniqueArray(repoId, { selector: (id) => id.toLowerCase(), maxLength: 14 })
  .chain((ids) =>
    fc.tuple(
      ...ids.map((id) =>
        fc.record({
          id: fc.constant(id),
          downloads: fc.nat(1_000_000),
          bases: fc.array(
            fc.record({
              relation: fc.constantFrom(...RELATIONS),
              id: fc.oneof(repoId, fc.constant("elsewhere/original")),
            }),
            { maxLength: 3 },
          ),
        }),
      ),
    ),
  )

const total = (list: ReadonlyArray<HuggingFaceRepo>) =>
  list.reduce((sum, repo) => sum + repo.downloads, 0)

describe("merging repackaged copies", () => {
  it.prop([repos])("never loses downloads: the merged total is the sum of the parts", (list) => {
    expect(total(mergeRepos(list))).toBe(total(list))
  })

  it.prop([repos])("is idempotent", (list) => {
    const once = mergeRepos(list)
    expect(mergeRepos(once)).toEqual(once)
  })

  it.prop([repos])("keeps only repos it was given, ranked by downloads", (list) => {
    const merged = mergeRepos(list)
    const ids = new Set(list.map((repo) => repo.id))
    expect(merged.every((repo) => ids.has(repo.id))).toBe(true)
    expect(merged.map((repo) => repo.downloads)).toEqual(
      merged.map((repo) => repo.downloads).toSorted((a, b) => b - a),
    )
    expect(new Set(merged.map((repo) => repo.id.toLowerCase())).size).toBe(merged.length)
  })

  it.prop([fc.nat(1_000_000), fc.nat(1_000_000), fc.constantFrom(...SLUGS)])(
    "folds a quantised copy into its original, and leaves one whose original is missing alone",
    (original, copy, slug) => {
      const bases = [{ relation: "quantized", id: `lab/${slug}` }]
      const copyRepo = { id: "other/copy", downloads: copy, bases }

      expect(mergeRepos([{ id: `lab/${slug}`, downloads: original, bases: [] }, copyRepo])).toEqual(
        [{ id: `lab/${slug}`, downloads: original + copy, bases: [] }],
      )
      expect(mergeRepos([copyRepo])).toEqual([copyRepo])
    },
  )

  it.prop([fc.nat(1_000_000), fc.nat(1_000_000)])(
    "folds a repack into the original it names, and a lab's own fine-tune stays its own row",
    (original, other) => {
      const finetune = [{ relation: "finetune", id: "lab/base" }]
      const merged = mergeRepos([
        { id: "lab/base", downloads: original, bases: [] },
        { id: "Comfy-Org/Base", downloads: other, bases: finetune },
        { id: "lab/base-instruct", downloads: 1, bases: finetune },
      ])

      expect(merged.map((repo) => [repo.id, repo.downloads])).toEqual(
        [
          ["lab/base", original + other],
          ["lab/base-instruct", 1],
        ].toSorted(
          (a, b) => Number(b[1]) - Number(a[1]) || String(a[0]).localeCompare(String(b[0])),
        ),
      )
    },
  )

  it.prop([fc.constantFrom("-gguf", "-awq", "_gptq", "-4bit", "-mlx", "-onnx", "-fp8", "-int4")])(
    "falls back to the name's quantisation suffix when no tag says what it copies",
    (suffix) => {
      const merged = mergeRepos([
        { id: "lab/model", downloads: 10, bases: [] },
        { id: `lab/model${suffix}`, downloads: 5, bases: [] },
      ])
      expect(merged.map((repo) => [repo.id, repo.downloads])).toEqual([["lab/model", 15]])
    },
  )
})

describe("reading a response", () => {
  it.prop([
    fc.array(
      fc.record({
        id: repoId,
        downloads: fc.nat(1_000),
        tags: fc.array(fc.string(), { maxLength: 4 }),
      }),
      { minLength: 1, maxLength: 10 },
    ),
  ])("keeps the repos that were downloaded, in order", (response) => {
    const read = parseRepos("test", response)
    expect(read.every((repo) => repo.downloads > 0)).toBe(true)
    expect(read.map((repo) => repo.id)).toEqual(
      response.filter((repo) => repo.downloads > 0).map((repo) => repo.id),
    )
  })

  it.prop([
    fc.array(
      fc.record({
        id: repoId,
        downloads: fc.integer({ min: 1, max: 1_000 }),
        pipeline_tag: fc.option(
          fc.constantFrom(
            ...GENERATIVE_PIPELINES,
            "feature-extraction",
            "sentence-similarity",
            "fill-mask",
            "text-classification",
            "object-detection",
          ),
          { nil: undefined },
        ),
      }),
      { minLength: 1, maxLength: 10 },
    ),
  ])("keeps a lab's generative models and drops its embedders and classifiers", (response) => {
    const kept = parseRepos("test", response, ({ pipeline }) => isGenerative(pipeline))
    expect(kept.map((repo) => repo.id)).toEqual(
      response
        .filter((repo) => repo.pipeline_tag == null || GENERATIVE_PIPELINES.has(repo.pipeline_tag))
        .map((repo) => repo.id),
    )
  })

  it.prop([fc.constantFrom("quantized", "finetune", "adapter", "merge"), repoId])(
    "reads the relation from the tag, and a bare tag only when no tag names one",
    (relation, id) => {
      expect(baseModelsOf([`base_model:${id}`, `base_model:${relation}:${id}`])).toEqual([
        { relation, id },
      ])
      expect(baseModelsOf([`base_model:${id}`, "gguf"])).toEqual([{ relation: null, id }])
    },
  )
})

describe("the boards", () => {
  const repoList = fc.uniqueArray(repoId, { minLength: 1, maxLength: 6 }).chain((ids) =>
    fc.tuple(
      ...ids.map((id) =>
        fc.record({
          id: fc.constant(id),
          downloads: fc.integer({ min: 1, max: 1e6 }),
          bases: fc.constant<Array<BaseModel>>([]),
        }),
      ),
    ),
  )

  const payload = fc.record({
    fetchedOn: fc.constant("2026-12-10"),
    labs: repoList,
    categories: fc.record(
      {
        image: repoList,
        video: repoList,
        "text-to-speech": repoList,
        "speech-to-text": repoList,
      },
      { requiredKeys: [] },
    ),
  })

  it.prop([payload])(
    "publishes the all-models board and each listed category under its pipeline's category, ranked by downloads",
    (value: HuggingFacePayload) => {
      const boards = new HuggingFaceUsage().boards(value)

      expect(boards.map((board) => board.category)).toEqual([
        null,
        ...HUGGING_FACE_PIPELINES.map(([, category]) => category).filter(
          (category) => value.categories[category] != null,
        ),
      ])
      for (const board of boards) {
        expect(board.unit).toBe("downloads")
        expect(board.cadence).toBeNull()
        expect(board.rows.map((row) => row.value)).toEqual(
          board.rows.map((row) => row.value).toSorted((a, b) => b - a),
        )
      }
    },
  )
})
