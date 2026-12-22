import { ProvidersService, type ProviderName } from "../providers"
import { releasesFrom, type Entry } from "./releases"

/** A board that scores each kind of model, and nothing else about it. */
const BOARDS = {
  image: "designArena",
  video: "designArenaVideo",
  "text-to-speech": "designArenaTts",
  "speech-to-speech": "bigBenchAudio",
  "speech-to-text": "artificialAnalysisSpeechToText",
} as const satisfies Record<NonNullable<Entry["makes"]>, ProviderName>

/**
 * The releases of an app that lists these models, each on a board for what it makes, and of an
 * OpenRouter that lists the ones with `listedAt`.
 */
export function releasesOf(all: ReadonlyArray<Entry>) {
  const models = all.filter((model) => model.listedAt == null)
  return releasesFrom(
    {
      entries: models.map(({ id, name, vendor, releaseDate }) => ({
        id,
        name,
        vendor,
        releaseDate,
        hue: null,
      })),
      logos: {},
      variants: ProvidersService.record((board) =>
        models
          .filter(({ makes }) => (makes ? BOARDS[makes] : "arena") === board)
          .map(({ id }) => ({ entryId: id })),
      ),
    },
    all.flatMap(({ id, name, listedAt, makes }) =>
      listedAt == null || makes === "speech-to-speech"
        ? []
        : [{ id: `lab/${id}`, name, maker: "lab", listedAt, makes }],
    ),
  )
}
