export type BaseModel = {
  /** How the repo relates to it: "quantized", "finetune", "adapter", "merge"; null when the tag names none. */
  relation: string | null
  id: string
}

export type HuggingFaceRepo = {
  id: string
  downloads: number
  bases: Array<BaseModel>
  /** Hugging Face's `pipeline_tag`: what kind of model it is, when the repo says. */
  pipeline?: string
}

/** Accounts whose repos are repackaged copies of other people's models, whatever the tags say. */
const REPACK_OWNERS = new Set(
  [
    "Comfy-Org",
    "unsloth",
    "mlx-community",
    "onnx-community",
    "Xenova",
    "lmstudio-community",
    "bartowski",
    "QuantStack",
    "city96",
    "ggml-org",
  ].map((owner) => owner.toLowerCase()),
)

const QUANTIZATION_SUFFIX =
  /(?:[-_](?:nvfp4|mxfp[48]|fp[48](?:[-_]block)?|awq|gptq|gguf(?:[-_]q[2-8]_\w+)?|mlx|onnx|coreml|int[48]|(?:bnb[-_])?[48]bit))+$/i

const BASE_MODEL_TAG = /^base_model:(?:(quantized|finetune|adapter|merge):)?([^/:\s]+\/[^/:\s]+)$/

/** The models a repo's tags say it was made from; the bare `base_model:` tags only when no tag names a relation. */
export function baseModelsOf(tags: ReadonlyArray<string>): Array<BaseModel> {
  const named: Array<BaseModel> = []
  const bare: Array<BaseModel> = []
  for (const tag of tags) {
    const match = BASE_MODEL_TAG.exec(tag)
    if (match) (match[1] ? named : bare).push({ relation: match[1] ?? null, id: match[2] })
  }
  return named.length > 0 ? named : bare
}

function ownerOf(id: string) {
  return id.slice(0, id.indexOf("/")).toLowerCase()
}

/** The keys of the listed repos this one may copy, best first. */
function originalsOf({ id, bases }: HuggingFaceRepo, listed: ReadonlyMap<string, unknown>) {
  const own = id.toLowerCase()
  const repackager = REPACK_OWNERS.has(ownerOf(id))
  const named = bases
    .filter(
      ({ relation }) =>
        relation === "quantized" || (repackager && (relation === "finetune" || relation === null)),
    )
    .map((base) => base.id.toLowerCase())
  const stem = id.replace(QUANTIZATION_SUFFIX, "").toLowerCase()
  return [...named, stem].filter((key) => key !== own && listed.has(key))
}

/**
 * Folds each repackaged copy (quantised, GGUF, ONNX, MLX, ComfyUI repacks) into the repo it
 * copies, found by its `base_model` tags and then by its name's quantisation suffix. A copy
 * whose original isn't listed keeps its own row. Downloads add up, so the total never changes;
 * merging the result again changes nothing.
 */
export function mergeRepos(repos: ReadonlyArray<HuggingFaceRepo>): Array<HuggingFaceRepo> {
  const listed = new Map<string, HuggingFaceRepo>()
  for (const repo of repos) {
    const key = repo.id.toLowerCase()
    const seen = listed.get(key)
    listed.set(key, seen ? { ...seen, downloads: seen.downloads + repo.downloads } : repo)
  }

  const originals = new Map<string, string>()
  const reaches = (from: string, target: string) => {
    for (let key: string | undefined = from; key != null; key = originals.get(key)) {
      if (key === target) return true
    }
    return false
  }
  const inOrder = [...listed].toSorted(([a], [b]) => a.localeCompare(b))
  for (const [key, repo] of inOrder) {
    const original = originalsOf(repo, listed).find((candidate) => !reaches(candidate, key))
    if (original) originals.set(key, original)
  }

  const totals = new Map<string, number>()
  for (const [key, repo] of listed) {
    let root = key
    while (originals.has(root)) root = originals.get(root)!
    totals.set(root, (totals.get(root) ?? 0) + repo.downloads)
  }

  return [...totals]
    .map(([key, downloads]) => ({ ...listed.get(key)!, downloads }))
    .toSorted((a, b) => b.downloads - a.downloads || a.id.localeCompare(b.id))
}
