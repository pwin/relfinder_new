import { compact, expand, isAbsoluteIri, localName, sparqlIri, sparqlString } from '@/rdf/terms'
import { localStore } from './local'
import { remoteSelect } from './remote'
import type { SourceConfig } from './types'

export interface Suggestion {
  iri: string
  label: string
  description?: string
  sourceId: string
}

const LOOKUP_TIMEOUT_MS = 10_000
const LIMIT = 10

/**
 * An IRI or a prefixed name needs no lookup: the original took anything starting `http://` as
 * the resource itself, and so does this.
 */
export function directInput(text: string): Suggestion | undefined {
  const t = text.trim().replace(/^<|>$/g, '')
  const iri = isAbsoluteIri(t) ? t : expand(t)
  if (!iri) return undefined
  return { iri, label: localName(iri), description: compact(iri) ?? iri, sourceId: '' }
}

export async function lookup(source: SourceConfig, text: string, signal: AbortSignal): Promise<Suggestion[]> {
  const q = text.trim()
  if (q.length < 2) return []
  const timed = AbortSignal.any([signal, AbortSignal.timeout(LOOKUP_TIMEOUT_MS)])
  switch (source.lookup) {
    case 'local':
      return (await localStore.lookup(q, LIMIT)).map(s => ({ ...s, description: compact(s.iri) ?? s.iri, sourceId: source.id }))
    case 'wikipedia':
      return wikipedia(source, q, timed)
    case 'wikidata':
      return wikidata(source, q, timed)
    case 'virtuoso':
    case 'sparql':
      return sparqlLookup(source, q, timed)
  }
}

/** Wikipedia titles are DBpedia resource names: `Kurt Gödel` is `dbr:Kurt_Gödel`. */
async function wikipedia(source: SourceConfig, q: string, signal: AbortSignal): Promise<Suggestion[]> {
  const lang = source.language || 'en'
  const url =
    `https://${lang}.wikipedia.org/w/api.php?action=opensearch&namespace=0&redirects=resolve&format=json&origin=*` +
    `&limit=${LIMIT}&search=${encodeURIComponent(q)}`
  const res = await fetch(url, { signal })
  if (!res.ok) throw new Error(`Wikipedia search answered HTTP ${res.status}`)
  const [, titles] = (await res.json()) as [string, string[]]
  const ns = source.resourceNamespace || 'http://dbpedia.org/resource/'
  return titles.map(title => {
    const name = title.replace(/ /g, '_').replace(/["#%<>?[\\\]^`{|}]/g, c => encodeURIComponent(c))
    return { iri: ns + name, label: title, description: 'dbr:' + name, sourceId: source.id }
  })
}

async function wikidata(source: SourceConfig, q: string, signal: AbortSignal): Promise<Suggestion[]> {
  const lang = source.language || 'en'
  const url =
    `https://www.wikidata.org/w/api.php?action=wbsearchentities&type=item&format=json&origin=*` +
    `&language=${lang}&uselang=${lang}&limit=${LIMIT}&search=${encodeURIComponent(q)}`
  const res = await fetch(url, { signal })
  if (!res.ok) throw new Error(`Wikidata search answered HTTP ${res.status}`)
  const data = (await res.json()) as { search?: { id: string; label?: string; description?: string }[] }
  return (data.search ?? []).map(item => ({
    iri: 'http://www.wikidata.org/entity/' + item.id,
    label: item.label ?? item.id,
    description: [item.id, item.description].filter(Boolean).join(' · '),
    sourceId: source.id,
  }))
}

async function sparqlLookup(source: SourceConfig, q: string, signal: AbortSignal): Promise<Suggestion[]> {
  const labels = source.labelPredicates.map(sparqlIri).join(' ')
  const lang = source.language ? ` FILTER(lang(?l) = "" || langMatches(lang(?l), ${sparqlString(source.language)}))` : ''
  let match: string
  if (source.lookup === 'virtuoso') {
    // Virtuoso's free-text index: whole words, with a trailing wildcard only where the word
    // has the four leading characters Virtuoso insists on.
    const words = q
      .toLowerCase()
      .split(/\s+/)
      .map(w => w.replace(/['"*\\()]/g, ''))
      .filter(Boolean)
      .map(w => (w.length >= 4 ? `'${w}*'` : `'${w}'`))
    match = `?l bif:contains ${sparqlString(words.join(' AND '))} .`
  } else {
    match = `FILTER(CONTAINS(LCASE(STR(?l)), ${sparqlString(q.toLowerCase())}))`
  }
  const query = `SELECT DISTINCT ?s ?l WHERE { VALUES ?lp { ${labels} } ?s ?lp ?l . ${match} FILTER(isIRI(?s))${lang} } LIMIT ${LIMIT}`
  const { rows } = (await remoteSelect(source, query, signal)).rows
  return rows.map(r => ({ iri: r.s.v, label: r.l.v, description: compact(r.s.v) ?? r.s.v, sourceId: source.id }))
}
