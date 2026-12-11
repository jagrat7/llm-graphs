import type { CachedPayload } from "../cache/cache"
import type { ArtificialAnalysisPayload, DeepSWEPayload, ModelsDevPayload } from "../providers"
import type { AggregatorInputs } from "./model-aggregator.types"

import { ProvidersService } from "../providers"
import artificialAnalysisFixture from "./fixtures/artificial-analysis.json"
import metrFixture from "./fixtures/metr.json"
import arenaFixture from "./fixtures/arena.json"
import deepsweFixture from "./fixtures/deepswe.json"
import automationBenchFixture from "./fixtures/automation-bench.json"
import terminalBenchFixture from "./fixtures/terminal-bench.json"
import terminalBenchScienceFixture from "./fixtures/terminal-bench-science.json"
import modelsDevFixture from "./fixtures/models-dev.json"
import modelsDevListingFixture from "./fixtures/models-dev-listing.json"
import arcPrizeFixture from "./fixtures/arc-prize.json"
import cursorBenchFixture from "./fixtures/cursor-bench.json"
import frontierCodeFixture from "./fixtures/frontier-code.json"
import reactBenchFixture from "./fixtures/react-bench.json"
import sweBenchFixture from "./fixtures/swe-bench.json"
import liveCodeBenchFixture from "./fixtures/live-code-bench.json"
import designArenaFixture from "./fixtures/design-arena.json"
import designArenaVideoFixture from "./fixtures/design-arena-video.json"
import designArenaTtsFixture from "./fixtures/design-arena-tts.json"
import higgsfieldArenaImageFixture from "./fixtures/higgsfield-arena-image.json"
import higgsfieldArenaVideoFixture from "./fixtures/higgsfield-arena-video.json"
import higgsfieldArenaTextFixture from "./fixtures/higgsfield-arena-text.json"
import budgetPixelArenaFixture from "./fixtures/budgetpixel-arena.json"
import aaTextToImageFixture from "./fixtures/aa-text-to-image.json"
import aaTextToVideoFixture from "./fixtures/aa-text-to-video.json"
import aaTextToSpeechFixture from "./fixtures/aa-text-to-speech.json"
import artificialAnalysisSpeechToTextFixture from "./fixtures/artificial-analysis-speech-to-text.json"
import artificialAnalysisSpeechToSpeechFixture from "./fixtures/artificial-analysis-speech-to-speech.json"
import { catalogInput, metricSourceInput } from "./inputs"

export const fixtures = {
  sweBench: sweBenchFixture,
  liveCodeBench: liveCodeBenchFixture,
  designArena: designArenaFixture,
  designArenaVideo: designArenaVideoFixture,
  designArenaTts: designArenaTtsFixture,
  higgsfieldArenaImage: higgsfieldArenaImageFixture,
  higgsfieldArenaVideo: higgsfieldArenaVideoFixture,
  higgsfieldArenaText: higgsfieldArenaTextFixture,
  budgetPixelArena: budgetPixelArenaFixture,
  artificialAnalysisImage: aaTextToImageFixture,
  artificialAnalysisVideo: aaTextToVideoFixture,
  artificialAnalysisTts: aaTextToSpeechFixture,
  artificialAnalysisSpeechToText: artificialAnalysisSpeechToTextFixture,
  bigBenchAudio: artificialAnalysisSpeechToSpeechFixture,
  fullDuplexBench: artificialAnalysisSpeechToSpeechFixture,
  tauVoice: artificialAnalysisSpeechToSpeechFixture,
  cursorBench: cursorBenchFixture,
  frontierCode: frontierCodeFixture,
  reactBench: reactBenchFixture,
  arcPrize: arcPrizeFixture,
  automationBench: automationBenchFixture,
  terminalBench: terminalBenchFixture,
  terminalBenchScience: terminalBenchScienceFixture,
  metr: metrFixture,
  arena: arenaFixture,
  deepswe: deepsweFixture satisfies CachedPayload<DeepSWEPayload>,
  artificialAnalysis: artificialAnalysisFixture satisfies CachedPayload<ArtificialAnalysisPayload>,
  modelsDev: modelsDevFixture satisfies CachedPayload<ModelsDevPayload>,
  modelsDevListing: modelsDevListingFixture,
}

/** The aggregator's inputs built from the committed fixtures, for tests. */
export function fixtureInputs(
  artificialAnalysis: CachedPayload<ArtificialAnalysisPayload> = fixtures.artificialAnalysis,
): AggregatorInputs {
  return {
    metricSources: [
      metricSourceInput(ProvidersService.metricSources.artificialAnalysis, artificialAnalysis),
      metricSourceInput(ProvidersService.metricSources.deepswe, fixtures.deepswe),
    ],
    catalog: catalogInput(fixtures.modelsDev),
  }
}

export function allFixtureInputs(): AggregatorInputs {
  const inputs = fixtureInputs()
  inputs.metricSources.push(
    metricSourceInput(ProvidersService.metricSources.sweBench, fixtures.sweBench),
    metricSourceInput(ProvidersService.metricSources.liveCodeBench, fixtures.liveCodeBench),
    metricSourceInput(ProvidersService.metricSources.designArena, fixtures.designArena),
    metricSourceInput(ProvidersService.metricSources.designArenaVideo, fixtures.designArenaVideo),
    metricSourceInput(ProvidersService.metricSources.designArenaTts, fixtures.designArenaTts),
    metricSourceInput(
      ProvidersService.metricSources.higgsfieldArenaImage,
      fixtures.higgsfieldArenaImage,
    ),
    metricSourceInput(
      ProvidersService.metricSources.higgsfieldArenaVideo,
      fixtures.higgsfieldArenaVideo,
    ),
    metricSourceInput(
      ProvidersService.metricSources.higgsfieldArenaText,
      fixtures.higgsfieldArenaText,
    ),
    metricSourceInput(
      ProvidersService.metricSources.artificialAnalysisImage,
      fixtures.artificialAnalysisImage,
    ),
    metricSourceInput(ProvidersService.metricSources.budgetPixelArena, fixtures.budgetPixelArena),
    metricSourceInput(
      ProvidersService.metricSources.artificialAnalysisVideo,
      fixtures.artificialAnalysisVideo,
    ),
    metricSourceInput(
      ProvidersService.metricSources.artificialAnalysisTts,
      fixtures.artificialAnalysisTts,
    ),
    metricSourceInput(
      ProvidersService.metricSources.artificialAnalysisSpeechToText,
      fixtures.artificialAnalysisSpeechToText,
    ),
    metricSourceInput(ProvidersService.metricSources.bigBenchAudio, fixtures.bigBenchAudio),
    metricSourceInput(ProvidersService.metricSources.fullDuplexBench, fixtures.fullDuplexBench),
    metricSourceInput(ProvidersService.metricSources.tauVoice, fixtures.tauVoice),
    metricSourceInput(ProvidersService.metricSources.cursorBench, fixtures.cursorBench),
    metricSourceInput(ProvidersService.metricSources.frontierCode, fixtures.frontierCode),
    metricSourceInput(ProvidersService.metricSources.reactBench, fixtures.reactBench),
    metricSourceInput(ProvidersService.metricSources.arcPrize, fixtures.arcPrize),
    metricSourceInput(ProvidersService.metricSources.metr, fixtures.metr),
    metricSourceInput(ProvidersService.metricSources.arena, fixtures.arena),
    metricSourceInput(ProvidersService.metricSources.automationBench, fixtures.automationBench),
    metricSourceInput(ProvidersService.metricSources.terminalBench, fixtures.terminalBench),
    metricSourceInput(
      ProvidersService.metricSources.terminalBenchScience,
      fixtures.terminalBenchScience,
    ),
    metricSourceInput(ProvidersService.metricSources.modelsDevListing, fixtures.modelsDevListing),
  )
  return inputs
}
