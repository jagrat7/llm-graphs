import { fc, it } from "@fast-check/vitest"
import { afterEach, describe, expect, vi } from "vitest"

import { ModelsDevProvider } from "./models-dev"

afterEach(() => vi.unstubAllGlobals())

const GENERIC_LOGO = "<svg>generic</svg>"
const KNOWN_LOGOS = ["openai", "anthropic"]

const slug = fc.stringMatching(/^[a-z0-9][a-z0-9-]{0,8}$/)

const model = fc.record({
  vendor: fc.constantFrom("openai", "anthropic", "zhipuai", "mistral"),
  model: slug,
  name: fc.string({ minLength: 1 }),
  release_date: fc.option(fc.constantFrom("2026-09-04", "2025-01-01"), { nil: undefined }),
  family: fc.option(fc.constantFrom("gpt", "claude"), { nil: undefined }),
  cost: fc.option(fc.record({ input: fc.nat() }), { nil: undefined }),
})

const host = fc.oneof(
  fc.record({ id: slug, name: fc.string({ minLength: 1 }), models: fc.constant({}) }),
  fc.record({ id: fc.constant(""), name: fc.string() }),
  fc.jsonValue(),
)

describe("ModelsDevProvider", () => {
  it.prop([
    fc.uniqueArray(model, {
      minLength: 1,
      maxLength: 6,
      selector: (m) => `${m.vendor}/${m.model}`,
    }),
    fc.array(host, { maxLength: 4 }),
  ])(
    "keeps the trimmed catalog, sorted host names, and one logo per vendor",
    async (models, hosts) => {
      const catalog = Object.fromEntries(
        models.map(({ vendor, model: id, ...rest }) => [
          `${vendor}/${id}`,
          { id: `${vendor}/${id}`, ...rest },
        ]),
      )
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string | URL | Request) => {
          const path = new URL(input instanceof Request ? input.url : input).pathname
          if (path === "/models.json") return Response.json(catalog)
          if (path === "/api.json") return Response.json(Object.fromEntries(hosts.entries()))
          const lab = /^\/logos\/labs\/(.+)\.svg$/.exec(path)?.[1]
          return new Response(KNOWN_LOGOS.includes(lab ?? "") ? `<svg>${lab}</svg>` : GENERIC_LOGO)
        }),
      )
      const named = hosts.flatMap((candidate) => {
        const field = (key: string) =>
          candidate != null && typeof candidate === "object" ? Reflect.get(candidate, key) : null
        const [id, name] = [field("id"), field("name")]
        return typeof id === "string" && id && typeof name === "string" && name
          ? [{ id, name }]
          : []
      })
      const fetching = new ModelsDevProvider().fetchPayload()

      if (named.length === 0) {
        await expect(fetching).rejects.toThrow("listed no providers")
        return
      }
      const payload = await fetching
      const vendors = [...new Set(models.map(({ vendor }) => vendor))].toSorted()

      expect(payload.rows).toEqual(
        models.map(({ vendor, model: id, name, release_date, family }) => ({
          id: `${vendor}/${id}`,
          name,
          release_date: release_date ?? null,
          family: family ?? null,
        })),
      )
      expect(payload.providers).toEqual(
        named.toSorted((left, right) => left.id.localeCompare(right.id)),
      )
      expect(Object.keys(payload.logos).toSorted()).toEqual(vendors)
      for (const vendor of vendors)
        expect(payload.logos[vendor]).toBe(
          KNOWN_LOGOS.includes(vendor) ? `<svg>${vendor}</svg>` : GENERIC_LOGO,
        )
      expect(payload.genericLogo).toBe(GENERIC_LOGO)
    },
  )
})
