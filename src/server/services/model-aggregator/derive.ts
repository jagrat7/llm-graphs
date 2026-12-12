import type { MetricRow, ModelsDevModel, ProviderName, SourceName } from "../providers"

import { VENDOR_STYLES } from "../providers/models-dev/vendor-styles"
import { effortOrder, trailingDateLength } from "../providers/utils"
import type {
  EntryProvenance,
  MetadataSource,
  MetricSourceInput,
  ModelEntry,
  AggregatorInputs,
  ModelSnapshot,
  ModelVariant,
  VendorRule,
} from "./model-aggregator.types"

import {
  buildMatchContext,
  firstWord,
  keyOfWords,
  matchWords,
  normalizeId,
  spacingKeyOfWords,
  type MatchContext,
} from "./match-key"
import {
  CatalogIndex,
  catalogVendor,
  deriveName,
  earliestDate,
  modelColors,
  pickSourceName,
  slugify,
} from "./metadata"
import { editionId } from "../providers/editions"
import { ProvidersService } from "../providers"

/** One model as one source lists it, before it joins other sources. */
type SourceModel = {
  source: SourceName
  id: string
  key: string
  /** The key with no word breaks between wordy words, for joining names spaced differently. */
  spacingKey: string
  /** The key with a trailing snapshot date removed, and that date. */
  datelessKey: string
  date: string | null
  rows: Array<MetricRow>
  catalog: ModelsDevModel | null
}

type Cluster = {
  members: Array<SourceModel>
  joinedBy: EntryProvenance["joinedBy"]
}

export type KeyClash = { source: SourceName; key: string; ids: Array<string> }
export type DateGroup = { key: string; ids: Array<{ source: SourceName; id: string }> }

export type Derivation = {
  snapshot: ModelSnapshot
  provenance: Array<EntryProvenance>
  keyClashes: Array<KeyClash>
  unresolvedDateGroups: Array<DateGroup>
  /** Creator labels whose matched models point at more than one models.dev vendor. */
  splitCreators: Array<{ source: ProviderName; creator: string; vendors: Array<string> }>
  catalogVendors: ReadonlySet<string>
  /** Every metric row that became a variant. Any row missing here is a Failure. */
  attachedRows: ReadonlySet<MetricRow>
  inputs: AggregatorInputs
}

function sourceModel(
  source: SourceName,
  id: string,
  context: MatchContext,
  rows: Array<MetricRow>,
  catalog: ModelsDevModel | null,
): SourceModel {
  const words = matchWords(id, context)
  const dateLength = words.length > 1 ? trailingDateLength(words) : 0

  return {
    source,
    id,
    key: keyOfWords(words),
    spacingKey: spacingKeyOfWords(words),
    datelessKey: keyOfWords(dateLength > 0 ? words.slice(0, -dateLength) : words),
    date: dateLength > 0 ? words.slice(-dateLength).join("-") : null,
    rows,
    catalog,
  }
}

function variantKey(row: MetricRow) {
  return `${row.mode}/${row.level}/${row.harness ?? ""}/${row.configuration ?? ""}`
}

function groupBy<T>(items: Iterable<T>, keyOf: (item: T) => string) {
  const groups = new Map<string, Array<T>>()

  for (const item of items) {
    const key = keyOf(item)
    groups.set(key, [...(groups.get(key) ?? []), item])
  }

  return groups
}

function metricSourceModels(input: MetricSourceInput, context: MatchContext) {
  return Array.from(
    groupBy(input.rows, (row) => row.sourceModelId),
    ([id, rows]) => sourceModel(input.name, id, context, rows, null),
  )
}

/** A model that lists one variant twice can't stay whole; each spelling becomes its own model. */
function splitDuplicateVariants(model: SourceModel): Array<SourceModel> {
  const variants = new Set(model.rows.map(variantKey))
  if (variants.size === model.rows.length) return [model]

  return Array.from(
    groupBy(model.rows, (row) => row.rawId),
    ([rawId, rows]) => ({
      ...model,
      id: rawId,
      rows,
    }),
  )
}

/**
 * Two models from one source with the same key clash when they claim the same variant (or, in
 * the catalog, at all). Neither joins anything; each stays its own entry under its own spelling.
 */
function splitClashes(models: Array<SourceModel>) {
  const joinable: Array<SourceModel> = []
  const isolated: Array<SourceModel> = []
  const clashes: Array<KeyClash> = []

  for (const group of groupBy(models, (model) => `${model.source}|${model.key}`).values()) {
    const claims = group.flatMap((model) =>
      model.catalog ? ["catalog"] : model.rows.map(variantKey),
    )

    if (new Set(claims).size === claims.length) {
      joinable.push(...group)
      continue
    }

    clashes.push({
      source: group[0].source,
      key: group[0].key,
      ids: group
        .flatMap((model) => (model.catalog ? [model.id] : model.rows.map((row) => row.rawId)))
        .toSorted(),
    })
    isolated.push(...group.flatMap(splitDuplicateVariants))
  }

  return { joinable, isolated, clashes }
}

function sourcesOf(cluster: Cluster) {
  return new Set(cluster.members.map((member) => member.source))
}

/**
 * A dated and an undated id pair up only when each source brings at most one of the group's
 * models and the group has at most one distinct date. Anything else stays apart and is reported.
 */
function pairDates(clusters: Array<Cluster>) {
  const paired: Array<Cluster> = []
  const unresolved: Array<DateGroup> = []

  for (const [key, group] of groupBy(clusters, (cluster) => cluster.members[0].datelessKey)) {
    if (group.length === 1) {
      paired.push(group[0])
      continue
    }

    const perSource = new Map<SourceName, number>()
    for (const cluster of group) {
      for (const source of sourcesOf(cluster))
        perSource.set(source, (perSource.get(source) ?? 0) + 1)
    }
    const dates = new Set(
      group.map((cluster) => cluster.members[0].date).filter((date) => date != null),
    )

    if (
      perSource.size > 1 &&
      [...perSource.values()].every((count) => count === 1) &&
      dates.size <= 1
    ) {
      paired.push({ members: group.flatMap((cluster) => cluster.members), joinedBy: "date" })
      continue
    }

    paired.push(...group)
    if (perSource.size > 1) {
      unresolved.push({
        key,
        ids: group
          .flatMap((cluster) => cluster.members.map(({ source, id }) => ({ source, id })))
          .toSorted(
            (left, right) =>
              left.id.localeCompare(right.id) || left.source.localeCompare(right.source),
          ),
      })
    }
  }

  return { paired, unresolved }
}

/**
 * Models still apart whose names differ only in where words break, "HappyHorse-1.1" and "Happy
 * Horse 1.1", join when no source brings two of them. Otherwise they stay apart.
 */
function joinSpacing(clusters: Array<Cluster>) {
  const joined: Array<Cluster> = []

  for (const group of groupBy(clusters, (cluster) => cluster.members[0].spacingKey).values()) {
    const sources = group.flatMap((cluster) => [...sourcesOf(cluster)])
    if (group.length === 1 || new Set(sources).size < sources.length) {
      joined.push(...group)
      continue
    }

    joined.push({ members: group.flatMap((cluster) => cluster.members), joinedBy: "spacing" })
  }

  return joined
}

function isMetricSource(source: SourceName): source is ProviderName {
  return source !== "modelsDev"
}

/** A rating arena that borrows its cost board's measurements, when that board lists the model too. */
function defersToBoard(source: ProviderName, sources: ReadonlySet<SourceName>) {
  const board = ProvidersService.taskCostsFrom(source)
  return board != null && sources.has(board)
}

/**
 * The catalog's spelling, else the first metric source spelling. A rating arena's spelling
 * yields to its cost board's, so an arena joining a board's model never renames it.
 */
function entryId(cluster: Cluster) {
  const catalogMember = cluster.members.find((member) => member.catalog)
  if (catalogMember) return normalizeId(catalogMember.id)

  const sources = sourcesOf(cluster)
  return cluster.members
    .filter((member) => isMetricSource(member.source) && !defersToBoard(member.source, sources))
    .map((member) => normalizeId(member.id))
    .toSorted()[0]
}

function mostCommon(values: ReadonlyArray<string>) {
  const counts = groupBy(values, (value) => value)

  return (
    [...counts.entries()].toSorted(
      ([left, leftItems], [right, rightItems]) =>
        rightItems.length - leftItems.length || left.localeCompare(right),
    )[0]?.[0] ?? null
  )
}

type ResolvedMetadata = {
  name: string
  vendor: string | null
  releaseDate: string | null
  metadataFrom: MetadataSource
  vendorRule: VendorRule
  creator: string | null
}

/**
 * Maps each creator label to a vendor slug: by the models.dev vendors of its matched models, else
 * by the first words of its models, else by the label's own slug.
 */
function resolveCreators(clusters: Array<{ id: string; cluster: Cluster }>, catalog: CatalogIndex) {
  const votes = new Map<
    string,
    { source: ProviderName; vendors: Set<string>; words: Set<string> }
  >()

  for (const { id, cluster } of clusters) {
    const catalogMember = cluster.members.find((member) => member.catalog)

    for (const member of cluster.members) {
      if (!isMetricSource(member.source)) continue

      for (const row of member.rows) {
        const creator = row.metadata?.creator
        if (!creator) continue

        const vote = votes.get(creator) ?? {
          source: member.source,
          vendors: new Set(),
          words: new Set(),
        }
        if (catalogMember?.catalog) vote.vendors.add(catalogVendor(catalogMember.catalog))
        vote.words.add(firstWord(id))
        votes.set(creator, vote)
      }
    }
  }

  const vendorByCreator = new Map<string, { vendor: string; rule: VendorRule }>()
  const splitCreators: Derivation["splitCreators"] = []

  for (const [creator, vote] of [...votes.entries()].toSorted(([left], [right]) =>
    left.localeCompare(right),
  )) {
    if (vote.vendors.size === 1) {
      vendorByCreator.set(creator, { vendor: [...vote.vendors][0], rule: "creator vote" })
      continue
    }

    if (vote.vendors.size > 1) {
      splitCreators.push({ source: vote.source, creator, vendors: [...vote.vendors].toSorted() })
    } else {
      const wordVendors = new Set(
        [...vote.words]
          .map((word) => catalog.vendorForFirstWord(word))
          .filter((vendor) => vendor != null),
      )

      if (wordVendors.size === 1) {
        vendorByCreator.set(creator, { vendor: [...wordVendors][0], rule: "first-word vote" })
        continue
      }
    }

    vendorByCreator.set(creator, { vendor: slugify(creator), rule: "creator slug" })
  }

  return { vendorByCreator, splitCreators }
}

function resolveMetadata(
  id: string,
  cluster: Cluster,
  catalog: CatalogIndex,
  vendorByCreator: Map<string, { vendor: string; rule: VendorRule }>,
  metadataOrder: ReadonlyArray<ProviderName>,
): ResolvedMetadata {
  const catalogModel = cluster.members.find((member) => member.catalog)?.catalog

  if (catalogModel) {
    return {
      name: catalogModel.name,
      vendor: catalogVendor(catalogModel),
      releaseDate: catalogModel.release_date,
      metadataFrom: "modelsDev",
      vendorRule: "models.dev",
      creator: null,
    }
  }

  for (const source of metadataOrder) {
    const metadata = cluster.members
      .filter((member) => member.source === source)
      .flatMap((member) => member.rows.map((row) => row.metadata))
      .filter((value) => value != null)
    if (metadata.length === 0) continue

    const creator = mostCommon(
      metadata.map((value) => value.creator).filter((value) => value != null),
    )
    const resolved = creator ? vendorByCreator.get(creator) : undefined
    const fallbackVendor = catalog.vendorForFirstWord(firstWord(id))

    return {
      name: pickSourceName(metadata.map((value) => value.name)) ?? deriveName(id, catalog),
      vendor: resolved?.vendor ?? fallbackVendor,
      releaseDate: earliestDate(metadata.map((value) => value.releaseDate)),
      metadataFrom: source,
      vendorRule: resolved?.rule ?? (fallbackVendor ? "id first word" : "unknown"),
      creator,
    }
  }

  const vendor = catalog.vendorForFirstWord(firstWord(id))

  return {
    name: deriveName(id, catalog),
    vendor,
    releaseDate: null,
    metadataFrom: "derived",
    vendorRule: vendor ? "id first word" : "unknown",
    creator: null,
  }
}

function emptyVariants(): Record<ProviderName, Array<ModelVariant>> {
  return ProvidersService.record(() => [])
}

/** A run's place apart from its effort: the harness and configuration one effort line shares. */
function runOf(row: MetricRow) {
  return `${row.harness ?? ""}\u0000${row.configuration ?? ""}`
}

/** A reasoning (or possibly reasoning) run that names no effort. */
function unlabeled(row: MetricRow) {
  return row.mode !== "off" && row.level === "unknown"
}

/**
 * Drops a run that names no effort when the same source lists that model, harness, and
 * configuration at named efforts. It is most likely one of those efforts or the API default,
 * so it has no place on the effort line and would be drawn after `max`. A model listed
 * only without an effort keeps its row, and a non-reasoning run is never dropped: it is a
 * mode, not a missing level. A named run whose labels contradict each other is refused, so it
 * cannot vouch for the line either.
 */
export function withoutUnlabeledRuns(rows: ReadonlyArray<MetricRow>): Array<MetricRow> {
  const labeledRuns = new Set(
    rows.filter((row) => row.level !== "unknown" && !row.effortConflict).map(runOf),
  )

  return rows.filter((row) => !unlabeled(row) || !labeledRuns.has(runOf(row)))
}

function compareVariants(left: ModelVariant, right: ModelVariant) {
  return (
    left.entryId.localeCompare(right.entryId) ||
    left.mode.localeCompare(right.mode) ||
    left.level.localeCompare(right.level)
  )
}

/**
 * Turns every source's cached payload into one model list: one entry per model any metric source
 * lists, with each source's variant rows keyed by (entry id, mode, level). Pure, so a better rule
 * reapplies to everything on the next deploy.
 */
export function aggregateModels(inputs: AggregatorInputs): Derivation {
  const catalogPayload = inputs.catalog.payload
  const catalogModels = catalogPayload?.rows ?? []
  const context = buildMatchContext(
    catalogPayload?.providers.map((provider) => provider.id) ?? [],
    catalogModels.map((model) => model.id),
  )
  const catalog = new CatalogIndex(catalogModels)
  const editions = inputs.metricSources.flatMap(({ name, editions: state }) =>
    state?.archives.length
      ? [
          {
            family: name,
            original: state.original,
            current: state.current.version,
            previous: state.archives.map((archive) => archive.version),
          },
        ]
      : [],
  )
  const boards = inputs.metricSources.flatMap((input) => {
    const state = input.editions
    if (!state?.archives.length) return [input]
    const name = (version: string) => editionId(input.name, state.original, version)
    return [
      { ...input, name: name(state.current.version) },
      ...state.archives.map((archive) => ({
        ...input,
        name: name(archive.version),
        rows: archive.rows,
      })),
    ]
  })
  const metadataOrder = editions.length
    ? ProvidersService.names.flatMap((family) => {
        const listing = editions.find((item) => item.family === family)
        return listing
          ? [listing.current, ...listing.previous].map((version) =>
              editionId(family, listing.original, version),
            )
          : [family]
      })
    : ProvidersService.names
  const models = [
    ...boards.flatMap((input) => metricSourceModels(input, context)),
    ...catalogModels.map((model) => sourceModel("modelsDev", model.id, context, [], model)),
  ]
  const { joinable, isolated, clashes } = splitClashes(models)
  const keyed = Array.from(
    groupBy(joinable, (model) => model.key).values(),
    (members): Cluster => ({
      members,
      joinedBy: "key",
    }),
  )
  const { paired, unresolved } = pairDates(keyed)
  const joined = joinSpacing(paired)
    .filter((cluster) => cluster.members.some((member) => isMetricSource(member.source)))
    .map((cluster) => ({ id: entryId(cluster), cluster }))
  const taken = new Set(joined.map(({ id }) => id))
  const alone = isolated
    .filter((model) => isMetricSource(model.source))
    .toSorted(
      (left, right) => left.source.localeCompare(right.source) || left.id.localeCompare(right.id),
    )
    .map((model) => {
      const cluster: Cluster = { members: [model], joinedBy: "key" }
      return { own: entryId(cluster), cluster }
    })
  // Every model whose own id is free keeps it before any clash is settled, so a numbered id
  // never takes an id a reader may have saved for another model.
  const owned = new Set<(typeof alone)[number]>()
  for (const model of alone) {
    if (taken.has(model.own)) continue
    taken.add(model.own)
    owned.add(model)
  }
  const clusters = [
    ...joined,
    ...alone.map((model) => {
      if (owned.has(model)) return { id: model.own, cluster: model.cluster }
      // Without its vendor prefix, a clashing id can land on a joined entry's id, and two
      // spellings that clash (`GPT 5`, `gpt-5`) normalize to one id.
      const base = normalizeId(model.cluster.members[0].id.replaceAll("/", "-"))
      let id = base
      for (let copy = 2; taken.has(id); copy += 1) id = `${base}-${copy}`
      taken.add(id)
      return { id, cluster: model.cluster }
    }),
  ].toSorted((left, right) => left.id.localeCompare(right.id))
  const { vendorByCreator, splitCreators } = resolveCreators(clusters, catalog)
  const entries: Array<ModelEntry> = []
  const provenance: Array<EntryProvenance> = []
  const variants = emptyVariants()
  for (const board of boards) variants[board.name] = []
  const vendors = new Set<string>()
  const attachedRows = new Set<MetricRow>()

  for (const { id, cluster } of clusters) {
    const metadata = resolveMetadata(id, cluster, catalog, vendorByCreator, metadataOrder)
    if (metadata.vendor) vendors.add(metadata.vendor)

    entries.push({
      id,
      name: metadata.name,
      vendor: metadata.vendor,
      hue: null,
      releaseDate: metadata.releaseDate,
    })
    provenance.push({
      id,
      members: cluster.members
        .map(({ source, id: memberId }) => ({ source, id: memberId }))
        .toSorted(
          (left, right) =>
            left.source.localeCompare(right.source) || left.id.localeCompare(right.id),
        ),
      metadataFrom: metadata.metadataFrom,
      vendorRule: metadata.vendorRule,
      creator: metadata.creator,
      joinedBy: cluster.joinedBy,
    })

    const rowsBySource = new Map<ProviderName, Array<MetricRow>>()
    for (const member of cluster.members) {
      if (!isMetricSource(member.source)) continue
      for (const row of member.rows) attachedRows.add(row)
      rowsBySource.set(member.source, [...(rowsBySource.get(member.source) ?? []), ...member.rows])
    }

    for (const [source, rows] of rowsBySource) {
      for (const row of withoutUnlabeledRuns(rows)) {
        variants[source].push({
          entryId: id,
          mode: row.mode,
          level: row.level,
          effortOrder: effortOrder(row.mode, row.level),
          metrics: row.metrics,
          ...(row.harness ? { harness: row.harness } : {}),
          ...(row.configuration ? { configuration: row.configuration } : {}),
          ...(row.configurationKnown === false ? { configurationKnown: false as const } : {}),
          ...(row.measurements ? { measurements: row.measurements } : {}),
          ...(row.effortConflict ? { refused: true as const } : {}),
        })
      }
    }
  }

  const colors = modelColors(entries, (vendor) => VENDOR_STYLES[vendor])
  for (const entry of entries) Object.assign(entry, colors.get(entry.id))

  const logos: Record<string, string> = {}
  for (const vendor of [...vendors].toSorted()) {
    const logo = VENDOR_STYLES[vendor]?.logo ?? catalogPayload?.logos[vendor]
    if (logo && logo !== catalogPayload?.genericLogo) logos[vendor] = logo
  }

  const fetchedAtOf = (name: ProviderName) =>
    inputs.metricSources.find((input) => input.name === name)?.fetchedAt ?? null
  const fetchedAt: Record<SourceName, string | null> = {
    ...ProvidersService.record(fetchedAtOf),
    modelsDev: inputs.catalog.fetchedAt,
  }

  for (const rows of Object.values(variants)) rows.sort(compareVariants)
  return {
    snapshot: {
      ...(editions.length ? { editions } : {}),
      entries,
      logos,
      variants,
      fetchedAt,
    },
    provenance,
    keyClashes: clashes,
    unresolvedDateGroups: unresolved,
    splitCreators,
    catalogVendors: new Set(catalogModels.map((model) => catalogVendor(model))),
    attachedRows,
    inputs,
  }
}
