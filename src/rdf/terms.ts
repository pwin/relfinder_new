/**
 * The one term model the app uses, whichever engine answered.
 *
 * Remote endpoints answer in SPARQL Results JSON and HOLOS (semops-wasm) answers in RDF/JS shape; both
 * are converted to this at the edge, so nothing past `sources/` knows which one it was.
 * Short field names because a search can hold tens of thousands of these.
 */
export type Term =
  | { t: 'iri'; v: string }
  | { t: 'bnode'; v: string }
  | { t: 'lit'; v: string; lang?: string; dt?: string }

export type Row = Record<string, Term>

export interface Rows {
  vars: string[]
  rows: Row[]
}

export const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#'
export const RDFS = 'http://www.w3.org/2000/01/rdf-schema#'
export const OWL = 'http://www.w3.org/2002/07/owl#'
export const RDF_TYPE = RDF + 'type'
export const RDFS_LABEL = RDFS + 'label'
export const RDFS_SUBCLASSOF = RDFS + 'subClassOf'
export const OWL_SAMEAS = OWL + 'sameAs'

/** Prefixes used only for display and for typing prefixed names into an input. */
export const PREFIXES: Record<string, string> = {
  rdf: RDF,
  rdfs: RDFS,
  owl: OWL,
  xsd: 'http://www.w3.org/2001/XMLSchema#',
  skos: 'http://www.w3.org/2004/02/skos/core#',
  foaf: 'http://xmlns.com/foaf/0.1/',
  dct: 'http://purl.org/dc/terms/',
  dc: 'http://purl.org/dc/elements/1.1/',
  schema: 'http://schema.org/',
  prov: 'http://www.w3.org/ns/prov#',
  org: 'http://www.w3.org/ns/org#',
  geo: 'http://www.opengis.net/ont/geosparql#',
  dbo: 'http://dbpedia.org/ontology/',
  dbp: 'http://dbpedia.org/property/',
  dbr: 'http://dbpedia.org/resource/',
  wd: 'http://www.wikidata.org/entity/',
  wdt: 'http://www.wikidata.org/prop/direct/',
  mm: 'https://example.org/middlemarch/',
  // The Semantechs courses' Bookshop Trail.
  bt: 'https://example.org/bookshop-trail/',
  bs: 'https://example.org/bookshop-trail/schema#',
}

/**
 * An IRI written for a SPARQL query.
 *
 * SPARQL's IRIREF forbids a handful of characters that do turn up in published IRIs (spaces,
 * braces, backslashes). They are percent-encoded rather than rejected: the result may name a
 * different resource, but a query that does not parse names none, and fails every other
 * pattern in the batch with it.
 */
export function sparqlIri(iri: string): string {
  return '<' + iri.replace(/[\u0000- <>"{}|^`\\]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')) + '>'
}

/** A string literal written for a SPARQL query. */
export function sparqlString(value: string): string {
  return '"' + value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r') + '"'
}

/** `dbr:Albert_Einstein` for a known namespace, otherwise undefined. */
export function compact(iri: string): string | undefined {
  let best: string | undefined
  let bestLen = 0
  for (const [prefix, ns] of Object.entries(PREFIXES)) {
    if (iri.startsWith(ns) && ns.length > bestLen && /^[\p{L}\p{N}_.\-%()]*$/u.test(iri.slice(ns.length))) {
      best = prefix + ':' + iri.slice(ns.length)
      bestLen = ns.length
    }
  }
  return best
}

/** Expands `dbr:Berlin`, or returns undefined when the text is not a known prefixed name. */
export function expand(text: string): string | undefined {
  const m = /^([A-Za-z][\w-]*):(\S*)$/.exec(text.trim())
  if (!m || !(m[1] in PREFIXES)) return undefined
  return PREFIXES[m[1]] + m[2]
}

/**
 * A readable name taken from the IRI itself: the last segment, unescaped, with underscores as
 * spaces. The original RelFinder labelled everything this way until the real label arrived,
 * and it is still the right first guess.
 */
export function localName(iri: string): string {
  const trimmed = iri.endsWith('/') || iri.endsWith('#') ? iri.slice(0, -1) : iri
  const cut = Math.max(trimmed.lastIndexOf('#'), trimmed.lastIndexOf('/'), trimmed.lastIndexOf(':'))
  let name = trimmed.slice(cut + 1) || trimmed
  try {
    name = decodeURIComponent(name)
  } catch {
    // A stray % that is not an escape: keep the raw text.
  }
  return name.replace(/_/g, ' ')
}

/** The identity of a term as a node in the graph. Blank nodes are only unique per source. */
export function nodeKey(term: Term, sourceId: string): string {
  switch (term.t) {
    case 'iri':
      return term.v
    case 'bnode':
      return `_:${sourceId}:${term.v}`
    case 'lit':
      return '"' + term.v + '"' + (term.lang ? '@' + term.lang : term.dt ? '^^' + term.dt : '')
  }
}

export function isAbsoluteIri(text: string): boolean {
  return /^[a-z][a-z0-9+.-]*:[^\s<>"]+$/i.test(text) && /^(https?|urn|tag|did|mailto|file):/i.test(text)
}
