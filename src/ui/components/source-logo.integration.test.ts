import { fc, it } from "@fast-check/vitest"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect } from "vitest"

import { ProvidersService } from "#/server/services/providers"
import { SourceLogo } from "./source-logo"

const sources = [...new Set(Object.values(ProvidersService.info().metricProviders).flat())]

describe("source logo surface colors", () => {
  it.prop([fc.constantFrom(...sources)], { numRuns: sources.length * 3 })(
    "lets a monochrome mark inherit the surface text color, and leaves colored brands and images as they are",
    (source) => {
      const brand = renderToStaticMarkup(createElement(SourceLogo, { source }))
      const inherited = renderToStaticMarkup(
        createElement(SourceLogo, { source, monochromeColor: "inherit" }),
      )

      if (brand.includes("light-dark(")) {
        expect(inherited).toContain('style="color:inherit"')
        expect(inherited).not.toContain("light-dark(")
      } else {
        expect(inherited).toBe(brand)
      }
    },
  )
})
