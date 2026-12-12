import { editionId } from "./editions"
import { retiredBenchmarks } from "./retired"
import { ArtificialAnalysisProvider } from "./artificial-analysis/artificial-analysis"
import { METRProvider } from "./metr/metr"
import { ArenaProvider } from "./arena/arena"
import { AutomationBenchProvider } from "./automation-bench/automation-bench"
import { ARCPrizeProvider } from "./arc-prize/arc-prize"
import { CursorBenchProvider } from "./cursor-bench/cursor-bench"
import { FrontierCodeProvider } from "./frontier-code/frontier-code"
import { ReactBenchProvider } from "./react-bench/react-bench"
import {
  DESIGN_ARENA_TTS,
  DESIGN_ARENA_VIDEO,
  DesignArenaProvider,
} from "./design-arena/design-arena"
import {
  AA_TEXT_TO_IMAGE,
  AA_TEXT_TO_SPEECH,
  AA_TEXT_TO_VIDEO,
  ArtificialAnalysisArenaProvider,
} from "./artificial-analysis/media-arena"
import { ArtificialAnalysisSpeechToTextProvider } from "./artificial-analysis/speech-to-text"
import {
  ArtificialAnalysisSpeechProvider,
  BIG_BENCH_AUDIO,
  FULL_DUPLEX_BENCH,
  TAU_VOICE,
} from "./artificial-analysis/speech-to-speech"
import {
  HIGGSFIELD_ARENA_TEXT,
  HIGGSFIELD_ARENA_VIDEO,
  HiggsfieldArenaProvider,
} from "./higgsfield-arena/higgsfield-arena"
import { BudgetPixelArenaProvider } from "./budgetpixel-arena/budgetpixel-arena"
import { TerminalBenchProvider } from "./terminal-bench/terminal-bench"
import { TerminalBenchScienceProvider } from "./terminal-bench-science/terminal-bench-science"
import { ModelsDevProvider } from "./models-dev/models-dev"
import { ModelsDevListingProvider } from "./models-dev/listing"
import {
  METRIC_KEYS,
  type EditionListing,
  type MetricKey,
  type ProviderName,
  type ProvidersInfo,
} from "./provider.types"
import { metricNotes } from "./utils"

/** Benchmarks offered first for the metrics they publish, most preferred first. */
const DEFAULT_SOURCES: Array<string> = ["frontierCode", "terminalBench"]

function defaultRank(name: string) {
  const rank = DEFAULT_SOURCES.indexOf(name)

  return rank === -1 ? DEFAULT_SOURCES.length : rank
}

/** Register a provider once here; downloading, metadata, diagnostics and UI discovery follow. */
const metricSources = {
  artificialAnalysis: new ArtificialAnalysisProvider(),
  metr: new METRProvider(),
  arena: new ArenaProvider(),
  automationBench: new AutomationBenchProvider(),
  terminalBench: new TerminalBenchProvider(),
  terminalBenchScience: new TerminalBenchScienceProvider(),
  arcPrize: new ARCPrizeProvider(),
  cursorBench: new CursorBenchProvider(),
  frontierCode: new FrontierCodeProvider(),
  reactBench: new ReactBenchProvider(),
  designArena: new DesignArenaProvider(),
  designArenaVideo: new DesignArenaProvider(DESIGN_ARENA_VIDEO),
  designArenaTts: new DesignArenaProvider(DESIGN_ARENA_TTS),
  higgsfieldArenaImage: new HiggsfieldArenaProvider(),
  higgsfieldArenaVideo: new HiggsfieldArenaProvider(HIGGSFIELD_ARENA_VIDEO),
  higgsfieldArenaText: new HiggsfieldArenaProvider(HIGGSFIELD_ARENA_TEXT),
  artificialAnalysisImage: new ArtificialAnalysisArenaProvider(AA_TEXT_TO_IMAGE),
  artificialAnalysisVideo: new ArtificialAnalysisArenaProvider(AA_TEXT_TO_VIDEO),
  artificialAnalysisTts: new ArtificialAnalysisArenaProvider(AA_TEXT_TO_SPEECH),
  artificialAnalysisSpeechToText: new ArtificialAnalysisSpeechToTextProvider(),
  bigBenchAudio: new ArtificialAnalysisSpeechProvider(BIG_BENCH_AUDIO),
  fullDuplexBench: new ArtificialAnalysisSpeechProvider(FULL_DUPLEX_BENCH),
  tauVoice: new ArtificialAnalysisSpeechProvider(TAU_VOICE),
  budgetPixelArena: new BudgetPixelArenaProvider(),
  modelsDevListing: new ModelsDevListingProvider(),
}

export type RegisteredProviderName = keyof typeof metricSources

/** Where a ratings-only source's charts read task cost and duration, if it names one. */
function taskCostsFrom(name: ProviderName) {
  const source = metricSources[name]
  return source instanceof ArtificialAnalysisArenaProvider ? source.taskCostsFrom : undefined
}

function taskCosts(name: ProviderName) {
  const board = taskCostsFrom(name)
  return board ? { taskCostsFrom: board } : {}
}

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the registry defines this union
const names = Object.keys(metricSources) as Array<ProviderName>

function record<T>(make: (name: ProviderName) => T): Record<ProviderName, T> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- all registry keys are populated
  return Object.fromEntries(names.map((name) => [name, make(name)])) as Record<ProviderName, T>
}

export const ProvidersService = {
  metricSources,
  catalog: new ModelsDevProvider(),
  names,
  record,
  taskCostsFrom,
  providersFor(metric: MetricKey): Array<ProviderName> {
    return (
      ProvidersService.names
        .filter((name) => metricSources[name].metrics[metric] != null)
        // Keep the chosen benchmark defaults as new sources are registered.
        .toSorted((a, b) => defaultRank(a) - defaultRank(b))
    )
  },
  info(editions: Array<EditionListing> = []): ProvidersInfo {
    const info: ProvidersInfo = {
      displayNames: record((name) => metricSources[name].displayName),
      sources: record((name) => ({
        href: metricSources[name].href,
        abbreviation: metricSources[name].abbreviation,
        publisher: metricSources[name].publisher,
        category: metricSources[name].category,
        summary: metricSources[name].summary,
        ...taskCosts(name),
      })),
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- all metric keys are populated
      metricProviders: Object.fromEntries(
        METRIC_KEYS.map((key) => [key, ProvidersService.providersFor(key)]),
      ) as ProvidersInfo["metricProviders"],
      notes: record((name) => metricNotes(metricSources[name].metrics)),
      scopes: record((name) =>
        Object.fromEntries(
          METRIC_KEYS.flatMap((key) =>
            metricSources[name].metrics[key]?.scope === "model" ? [[key, "model"]] : [],
          ),
        ),
      ),
      presentation: record((name) =>
        Object.fromEntries(
          METRIC_KEYS.flatMap((key) => {
            const presentation = metricSources[name].metrics[key]?.presentation
            return presentation ? [[key, presentation]] : []
          }),
        ),
      ),
    }
    for (const { family, original, current, previous } of editions) {
      const id = (version: string) => editionId(family, original, version)
      const active = id(current)
      for (const version of [...previous, current]) {
        const key = id(version)
        info.displayNames[key] = metricSources[family].displayName.replace(original, version)
        info.sources[key] = { ...info.sources[family], archived: key !== active }
        info.scopes[key] = info.scopes[family]
        info.presentation[key] = info.presentation[family]
        info.notes[key] = Object.fromEntries(
          Object.entries(info.notes[family]).map(([metric, note]) => [
            metric,
            note.replace(original, version),
          ]),
        )
      }
      for (const providers of Object.values(info.metricProviders)) {
        const position = providers.indexOf(family)
        if (position !== -1) providers.splice(position, 1, active, ...previous.map(id))
      }
    }
    for (const family of retiredBenchmarks) {
      const versions = editions.find((item) => item.family === family)
      const ids = versions
        ? [...versions.previous, versions.current].map((v) =>
            editionId(family, versions.original, v),
          )
        : [family]
      for (const id of ids) info.sources[id].retired = true
    }
    return info
  },
}

export type * from "./provider.types"
export type * from "./artificial-analysis/artificial-analysis.types"
export type * from "./models-dev/models-dev.types"
export type * from "./metr/metr.types"
export type * from "./arena/arena.types"
