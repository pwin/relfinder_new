import { OWL_SAMEAS, RDFS_LABEL, RDFS_SUBCLASSOF, RDF_TYPE } from '@/rdf/terms'

/**
 * How suggestions are found while typing.
 *
 * - `wikipedia`: Wikipedia's title search, mapped to DBpedia resource IRIs. DBpedia's own
 *   full-text index took 5–10 s per keystroke when measured (November 2026) and its Lookup
 *   service did not answer, while a DBpedia resource name is a Wikipedia title.
 * - `wikidata`: Wikidata's `wbsearchentities` API.
 * - `virtuoso`: `bif:contains` on the label properties, for other Virtuoso endpoints.
 * - `sparql`: `CONTAINS(LCASE(…))` on the label properties. Works anywhere; slow on big stores.
 * - `local`: an index the local store builds after each load.
 */
export type LookupKind = 'wikipedia' | 'wikidata' | 'virtuoso' | 'sparql' | 'local'

export interface SourceConfig {
  id: string
  kind: 'remote' | 'local'
  name: string
  enabled: boolean
  /** Remote only. */
  endpoint: string
  /** `auto` sends GET while the URL stays short, which HTTP caches can keep, and POST after. */
  method: 'auto' | 'GET' | 'POST'
  defaultGraph: string
  /** Requests in flight to this endpoint at once. Public endpoints ask for restraint. */
  concurrency: number
  timeoutMs: number
  lookup: LookupKind
  /** Preferred label language. Empty means any. */
  language: string
  labelPredicates: string[]
  typePredicate: string
  subClassPredicate: string
  /** Only types in these namespaces count as classes. Empty means all. */
  classNamespaces: string[]
  /** Never followed in a path. */
  ignoredPredicates: string[]
  /** If set, only predicates in these namespaces are followed. */
  predicateNamespaces: string[]
  /**
   * Where this source's own resource IRIs live. An input whose IRI is elsewhere is translated
   * through `owl:sameAs` before this source is searched for it, which is what lets a DBpedia
   * resource and a Wikidata item be related in one search. Empty means "use IRIs as they are".
   */
  resourceNamespace: string
  sameAsPredicate: string
  /**
   * Predicate IRI prefix → the prefix of the entity that carries its label. Wikidata labels
   * `wd:P463`, not `wdt:P463`.
   */
  predicateLabelMap: [string, string][]
  colour: string
}

export const MAX_REMOTE_SOURCES = 5

/** Categorical colours for sources; distinct from the accent, the selection and the highlight. */
export const SOURCE_COLOURS = ['#2a9d8f', '#e76f51', '#8e5cc8', '#e9a23b', '#3a86c8']
export const LOCAL_COLOUR = '#495057'

const DBPEDIA_IGNORED = [
  RDF_TYPE,
  OWL_SAMEAS,
  'http://purl.org/dc/terms/subject',
  'http://www.w3.org/2004/02/skos/core#subject',
  'http://dbpedia.org/ontology/wikiPageWikiLink',
  'http://dbpedia.org/ontology/wikiPageRedirects',
  'http://dbpedia.org/ontology/wikiPageDisambiguates',
  'http://dbpedia.org/ontology/wikiPageExternalLink',
  'http://dbpedia.org/property/wikiPageUsesTemplate',
  'http://dbpedia.org/property/wordnet_type',
  'http://dbpedia.org/property/wikilink',
  'http://xmlns.com/foaf/0.1/primaryTopic',
  'http://xmlns.com/foaf/0.1/isPrimaryTopicOf',
  'http://xmlns.com/foaf/0.1/depiction',
  'http://dbpedia.org/ontology/thumbnail',
  'http://www.w3.org/ns/prov#wasDerivedFrom',
  'http://www.w3.org/2000/01/rdf-schema#seeAlso',
  'http://purl.org/linguistics/gold/hypernym',
]

const GENERIC_LABELS = [
  RDFS_LABEL,
  'http://www.w3.org/2004/02/skos/core#prefLabel',
  'http://xmlns.com/foaf/0.1/name',
  'http://schema.org/name',
  'http://purl.org/dc/terms/title',
]

export type PresetId = 'dbpedia' | 'wikidata' | 'generic'

export function presetSource(preset: PresetId, id: string, colour: string): SourceConfig {
  const base: SourceConfig = {
    id,
    kind: 'remote',
    name: 'SPARQL endpoint',
    enabled: true,
    endpoint: '',
    method: 'auto',
    defaultGraph: '',
    concurrency: 3,
    timeoutMs: 30_000,
    lookup: 'sparql',
    language: 'en',
    labelPredicates: GENERIC_LABELS,
    typePredicate: RDF_TYPE,
    subClassPredicate: RDFS_SUBCLASSOF,
    classNamespaces: [],
    ignoredPredicates: [RDF_TYPE, OWL_SAMEAS],
    predicateNamespaces: [],
    resourceNamespace: '',
    sameAsPredicate: OWL_SAMEAS,
    predicateLabelMap: [],
    colour,
  }
  switch (preset) {
    case 'dbpedia':
      return {
        ...base,
        name: 'DBpedia',
        endpoint: 'https://dbpedia.org/sparql',
        // Answer times vary from under a second to tens of seconds for the same query, so more
        // in flight keeps one slow shape from holding up the rest. Well inside DBpedia's
        // published fair-use limits.
        concurrency: 6,
        lookup: 'wikipedia',
        labelPredicates: [RDFS_LABEL],
        classNamespaces: ['http://dbpedia.org/ontology/'],
        ignoredPredicates: DBPEDIA_IGNORED,
        resourceNamespace: 'http://dbpedia.org/resource/',
      }
    case 'wikidata':
      return {
        ...base,
        name: 'Wikidata',
        endpoint: 'https://query.wikidata.org/sparql',
        // The query service allows five parallel queries per client; one is left spare.
        concurrency: 4,
        lookup: 'wikidata',
        labelPredicates: [RDFS_LABEL],
        typePredicate: 'http://www.wikidata.org/prop/direct/P31',
        subClassPredicate: 'http://www.wikidata.org/prop/direct/P279',
        classNamespaces: ['http://www.wikidata.org/entity/'],
        // "instance of" and "subclass of" are Wikidata's rdf:type and rdfs:subClassOf, which the
        // original kept out of paths: every person meets every other at "human".
        ignoredPredicates: ['http://www.wikidata.org/prop/direct/P31', 'http://www.wikidata.org/prop/direct/P279'],
        // Direct claims only. Everything else in the graph is statement nodes, sitelinks and
        // metadata, which connect everything to everything.
        predicateNamespaces: ['http://www.wikidata.org/prop/direct/'],
        resourceNamespace: 'http://www.wikidata.org/entity/',
        predicateLabelMap: [['http://www.wikidata.org/prop/direct/', 'http://www.wikidata.org/entity/']],
      }
    case 'generic':
      return base
  }
}

/** A source for an endpoint named in a link: DBpedia and Wikidata get their presets. */
export function sourceForEndpoint(url: string, name: string, id: string, colour: string): SourceConfig {
  let host = ''
  try {
    host = new URL(url).hostname
  } catch {
    // Not a URL; the generic preset will report it when it is tested or searched.
  }
  const preset: PresetId = /(^|\.)dbpedia\.org$/.test(host) ? 'dbpedia' : host === 'query.wikidata.org' ? 'wikidata' : 'generic'
  const base = presetSource(preset, id, colour)
  return { ...base, endpoint: url, name: name || (preset === 'generic' ? host || 'SPARQL endpoint' : base.name) }
}

export function localSource(): SourceConfig {
  return {
    ...presetSource('generic', 'local', LOCAL_COLOUR),
    kind: 'local',
    name: 'Local store',
    lookup: 'local',
    language: '',
    concurrency: 1,
    timeoutMs: 0,
    ignoredPredicates: [RDF_TYPE],
  }
}

export function defaultSources(): SourceConfig[] {
  return [
    localSource(),
    presetSource('dbpedia', 'dbpedia', SOURCE_COLOURS[0]),
    { ...presetSource('wikidata', 'wikidata', SOURCE_COLOURS[1]), enabled: false },
  ]
}
