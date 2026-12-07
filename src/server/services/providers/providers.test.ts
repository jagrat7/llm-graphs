import { describe, expect, it } from "vitest"

import { allFixtureInputs } from "../model-aggregator/fixture-inputs"
import { ProvidersService } from "."
import { METRIC_KEYS } from "./provider.types"

describe("ProvidersService", () => {
  it("offers each metric from the sources that publish it, default first", () => {
    expect(ProvidersService.providersFor("score")[0]).toBe("frontierCode")
    expect(ProvidersService.providersFor("costPerTask")[0]).toBe("frontierCode")
    expect(ProvidersService.providersFor("durationSeconds")[0]).toBe("deepswe")
    expect(ProvidersService.providersFor("costPerMTokens")[0]).toBe("artificialAnalysis")
  })

  it("discovers every source's capabilities from real rows without a provider allowlist", () => {
    const inputs = allFixtureInputs().metricSources
    expect(new Set(inputs.map((input) => input.name))).toEqual(new Set(ProvidersService.names))
    for (const metric of METRIC_KEYS) {
      expect(
        ProvidersService.providersFor(metric).length,
        `${metric} has no source`,
      ).toBeGreaterThan(0)
      const measured = inputs
        .filter((input) => input.rows.some((row) => row.metrics[metric] != null))
        .map((input) => input.name)
      expect(new Set(ProvidersService.providersFor(metric)), metric).toEqual(new Set(measured))
    }
  })

  it("reads every real payload into rows the aggregator can join", () => {
    for (const input of allFixtureInputs().metricSources) {
      const runs = input.rows.map(
        (row) =>
          `${row.sourceModelId}|${row.mode}|${row.level}|${row.harness ?? ""}|${row.configuration ?? ""}`,
      )

      expect(new Set(runs).size, `${input.name} lists a run twice`).toBe(runs.length)
      for (const row of input.rows) {
        expect(row.sourceModelId.trim(), input.name).not.toBe("")
        expect(["on", "off", "unknown"], input.name).toContain(row.mode)
        expect(row.level, input.name).toMatch(/^[^A-Z]+$/)
        for (const value of Object.values(row.metrics)) {
          expect(value == null || (Number.isFinite(value) && value >= 0), input.name).toBe(true)
        }
      }
    }
  })
})

describe("ProvidersService.info", () => {
  it("returns serializable provider metadata with native score units and no downloader code", () => {
    const info = ProvidersService.info()

    expect(JSON.parse(JSON.stringify(info))).toEqual(info)
    expect(info.metricProviders.score).toEqual(ProvidersService.providersFor("score"))
    expect(info.presentation.metr.score).toEqual({
      label: "Task horizon (50%)",
      unit: "h",
      format: "hours",
    })
    expect(info.presentation.artificialAnalysis.score?.unit).toBe("points")
    expect(info.presentation.arena.score?.unit).toBe("points")
    expect(info.scopes.artificialAnalysis.costPerMTokens).toBe("model")
    expect(info.scopes.artificialAnalysis.inputPricePerMTokens).toBe("model")
    expect(info.scopes.artificialAnalysis.outputPricePerMTokens).toBe("model")
  })
})
