import { expand, isAbsoluteIri } from '@/rdf/terms'
import { DEFAULT_SETTINGS, type SearchSettings, type Terminal } from '@/search/engine'
import type { ShapeMode } from '@/search/pathQueries'

/**
 * Links that set up a search: which data to load, what to relate, where to look and how far.
 *
 *   ?data=<url>               RDF to load into the local store; repeatable. Also accepted as
 *                             dot= (turtle-editor-viewer's name), ttl=, rdf= and file=.
 *   &format=<name>            turtle, ntriples, nquads, trig, rdfxml or n3, if the file's
 *                             name does not say.
 *   &t=<iri>[~label[~source]] an input; repeatable. A prefixed name such as mm:StoneCourt
 *                             works too. Also accepted as input=. The same input twice
 *                             asks for its ego network.
 *   &ego=<iri>[~label]        shorthand for giving an input twice.
 *   &egolimit=<n>             the most neighbours in an ego network.
 *   &endpoint=<url>[~name]    a SPARQL endpoint to search; repeatable, up to five.
 *   &src=<id>,<id>            sources already set up in this browser to switch on.
 *   &len=<1-6>                the most links between inputs (also hops= or links=).
 *   &mode=relfinder|all       path shapes.
 *   &limit=<n>                results per query.
 *   &ignore=<iri>             a link type never to follow; repeatable.
 *   &run=0|1                  search at once; the default when two or more inputs are given.
 *   &example=<id>             one of the built-in examples.
 *
 * Parameters are read from the query string and from the fragment, so links made before
 * query strings were supported (#t=…&run=1) still work.
 */

export interface LinkRequest {
  data: string[]
  format?: string
  terminals: Terminal[]
  endpoints: { url: string; name: string }[]
  sourceIds: string[]
  maxLength?: number
  mode?: ShapeMode
  limit?: number
  egoLimit?: number
  ignoredLinks: string[]
  run?: boolean
  example?: string
}

const DATA_KEYS = ['data', 'dot', 'ttl', 'rdf', 'file']
const KNOWN = new Set([
  ...DATA_KEYS,
  ...['format', 't', 'input', 'ego', 'endpoint', 'src', 'len', 'hops', 'links', 'mode', 'limit', 'egolimit', 'ignore', 'run', 'example'],
])
const FORMATS = new Set(['turtle', 'ntriples', 'nquads', 'trig', 'rdfxml', 'n3'])

/**
 * A GitHub page for a file is HTML; the file itself is on raw.githubusercontent.com, which
 * also allows cross-origin requests. People copy the page address, so it is translated.
 */
export function normaliseDataUrl(raw: string): string {
  const url = raw.trim()
  const m = /^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)$/i.exec(url)
  return m ? `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}` : url
}

function toIri(text: string): string | undefined {
  const t = text.trim().replace(/^<|>$/g, '')
  if (!t) return undefined
  return isAbsoluteIri(t) ? t : expand(t)
}

function int(value: string | null, min: number, max: number): number | undefined {
  if (value === null || value.trim() === '') return undefined
  const n = Number(value)
  return Number.isInteger(n) ? Math.max(min, Math.min(max, n)) : undefined
}

/** Reads a link's parameters, or returns undefined if it carries none of ours. */
export function readLink(search: string, hash: string): LinkRequest | undefined {
  const p = new URLSearchParams()
  for (const part of [search.replace(/^\?/, ''), hash.replace(/^#/, '')]) {
    for (const [key, value] of new URLSearchParams(part)) p.append(key.toLowerCase(), value)
  }
  if (![...p.keys()].some(k => KNOWN.has(k))) return undefined

  // In the order the link gives them, whatever each one is called.
  const data = [...p]
    .filter(([key]) => DATA_KEYS.includes(key))
    .map(([, value]) => normaliseDataUrl(value))
    .filter(u => /^https?:\/\//i.test(u))
  const terminals: Terminal[] = []
  for (const value of [...p.getAll('t'), ...p.getAll('input')]) {
    const [ref, label = '', sourceId = ''] = value.split('~')
    const iri = toIri(ref)
    // Repeats are kept: an input given twice asks for its ego network.
    if (iri) terminals.push({ iri, label: label.trim(), sourceId: sourceId.trim() })
  }
  // ego=<iri> is shorthand for giving that input twice.
  for (const value of p.getAll('ego')) {
    const [ref, label = ''] = value.split('~')
    const iri = toIri(ref)
    if (!iri) continue
    const have = terminals.filter(t => t.iri === iri).length
    for (let k = have; k < 2; k += 1) terminals.push({ iri, label: label.trim(), sourceId: '' })
  }
  const endpoints = p
    .getAll('endpoint')
    .map(value => {
      const [url, name = ''] = value.split('~')
      return { url: url.trim(), name: name.trim() }
    })
    .filter(e => /^https?:\/\//i.test(e.url))
  const format = p.get('format')?.toLowerCase()
  const mode = p.get('mode')
  const run = p.get('run')
  return {
    data,
    format: format && FORMATS.has(format) ? format : undefined,
    terminals,
    endpoints,
    sourceIds: (p.get('src') ?? '').split(',').map(s => s.trim()).filter(Boolean),
    maxLength: int(p.get('len') ?? p.get('hops') ?? p.get('links'), 1, 6),
    mode: mode === 'all' || mode === 'relfinder' ? mode : undefined,
    limit: int(p.get('limit'), 1, 1000),
    egoLimit: int(p.get('egolimit'), 1, 2000),
    ignoredLinks: p.getAll('ignore').map(toIri).filter((x): x is string => !!x),
    run: run === null ? undefined : run !== '0' && run !== 'false',
    example: p.get('example') ?? undefined,
  }
}

/**
 * A link that repeats the current search, like the original's "Get URL for current search".
 * Self-contained: it names the endpoints and the data files by address, so it works in a
 * browser that has never been set up. Data loaded from local files cannot be included.
 */
export function shareUrl(
  base: string,
  terminals: Terminal[],
  remotes: { endpoint: string; name: string }[],
  dataUrls: string[],
  settings: SearchSettings,
): string {
  const p = new URLSearchParams()
  for (const url of dataUrls) p.append('data', url)
  for (const r of remotes) p.append('endpoint', r.name ? `${r.endpoint}~${r.name}` : r.endpoint)
  for (const t of terminals) p.append('t', [t.iri, t.label, t.sourceId].join('~').replace(/~+$/, ''))
  p.set('len', String(settings.maxLength))
  p.set('mode', settings.mode)
  if (settings.limit !== DEFAULT_SETTINGS.limit) p.set('limit', String(settings.limit))
  if (settings.egoLimit !== DEFAULT_SETTINGS.egoLimit) p.set('egolimit', String(settings.egoLimit))
  for (const iri of settings.ignoredLinks) p.append('ignore', iri)
  p.set('run', '1')
  return base + '?' + p.toString()
}
