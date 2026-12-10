import type { Row, Rows, Term } from '@/rdf/terms'
import { cacheGet, cacheKey, cachePut } from './cache'
import type { SourceConfig } from './types'

/**
 * Asks a remote endpoint a SELECT and returns its rows.
 *
 * Both request forms are "simple" requests in CORS terms — a GET with only an Accept header,
 * or a POST with a form body — so the browser sends no preflight OPTIONS first. On a slow
 * route to an endpoint that saves a full round trip per query, which is the cheapest
 * performance there is.
 */

const GET_URL_LIMIT = 1800

export class EndpointError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly timedOut = false,
    readonly retryAfterMs?: number,
  ) {
    super(message)
    this.name = 'EndpointError'
  }
}

export interface FetchOutcome {
  rows: Rows
  cached: boolean
  ms: number
}

/** Gateways and busy endpoints fail and then answer a moment later; these are worth asking again. */
const TRANSIENT = new Set([429, 500, 502, 503, 504])
const HTTP_RETRIES = 2
const TIMEOUT_RETRIES = 1

export async function remoteSelect(source: SourceConfig, query: string, signal: AbortSignal): Promise<FetchOutcome> {
  const key = cacheKey(source.endpoint, source.defaultGraph, query)
  const started = performance.now()
  const hit = await cacheGet(key)
  if (hit) return { rows: hit, cached: true, ms: performance.now() - started }

  let httpTries = 0
  let timeoutTries = 0
  for (;;) {
    try {
      const rows = await fetchOnce(source, query, signal)
      void cachePut(key, rows)
      return { rows, cached: false, ms: performance.now() - started }
    } catch (error) {
      if (signal.aborted || !(error instanceof EndpointError)) throw error
      let wait: number
      if (error.timedOut && timeoutTries < TIMEOUT_RETRIES) {
        timeoutTries += 1
        wait = 250
      } else if ((error.status === undefined ? !error.timedOut : TRANSIENT.has(error.status)) && httpTries < HTTP_RETRIES) {
        httpTries += 1
        wait = Math.min(5000, error.retryAfterMs ?? 700 * 2 ** (httpTries - 1))
      } else throw error
      await new Promise((resolve, reject) => {
        const t = setTimeout(resolve, wait)
        const stop = () => {
          clearTimeout(t)
          reject(signal.reason)
        }
        signal.addEventListener('abort', stop, { once: true })
      })
    }
  }
}

async function fetchOnce(source: SourceConfig, query: string, signal: AbortSignal): Promise<Rows> {
  const params = new URLSearchParams()
  params.set('query', query)
  if (source.defaultGraph) params.set('default-graph-uri', source.defaultGraph)
  const getUrl = source.endpoint + (source.endpoint.includes('?') ? '&' : '?') + params.toString()
  const useGet = source.method === 'GET' || (source.method === 'auto' && getUrl.length <= GET_URL_LIMIT)

  const timeout = source.timeoutMs > 0 ? AbortSignal.timeout(source.timeoutMs) : undefined
  const combined = timeout ? AbortSignal.any([signal, timeout]) : signal

  let response: Response
  try {
    response = await fetch(useGet ? getUrl : source.endpoint, {
      method: useGet ? 'GET' : 'POST',
      headers: useGet
        ? { Accept: 'application/sparql-results+json' }
        : { Accept: 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: useGet ? undefined : params.toString(),
      signal: combined,
    })
  } catch (cause) {
    if (signal.aborted) throw cause
    if (timeout?.aborted) throw new EndpointError(`no answer within ${Math.round(source.timeoutMs / 1000)} s`, undefined, true)
    // A network failure and a CORS refusal look the same from here, by design of the browser.
    throw new EndpointError(
      `request failed — the endpoint may be unreachable, or may not allow requests from this page (CORS)`,
    )
  }
  if (!response.ok) {
    const text = await response.text().catch(() => '')
    // Only the readable part of an HTML error page.
    const brief = text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 240)
    const retryAfter = Number(response.headers.get('Retry-After'))
    throw new EndpointError(
      `HTTP ${response.status}${brief ? ': ' + brief : ''}`,
      response.status,
      false,
      retryAfter > 0 ? retryAfter * 1000 : undefined,
    )
  }
  const json = await response.json().catch(() => {
    throw new EndpointError('the answer was not SPARQL Results JSON')
  })
  return fromResultsJson(json)
}

interface JsonTerm {
  type: string
  value: string
  'xml:lang'?: string
  datatype?: string
}

export function fromResultsJson(json: unknown): Rows {
  const data = json as { head?: { vars?: string[] }; results?: { bindings?: Record<string, JsonTerm>[] } }
  const vars = data.head?.vars ?? []
  const rows: Row[] = []
  for (const binding of data.results?.bindings ?? []) {
    const row: Row = {}
    for (const [name, term] of Object.entries(binding)) row[name] = fromJsonTerm(term)
    rows.push(row)
  }
  return { vars, rows }
}

function fromJsonTerm(term: JsonTerm): Term {
  switch (term.type) {
    case 'uri':
      return { t: 'iri', v: term.value }
    case 'bnode':
      return { t: 'bnode', v: term.value }
    default: {
      const lit: Term = { t: 'lit', v: term.value }
      if (term['xml:lang']) lit.lang = term['xml:lang']
      else if (term.datatype) lit.dt = term.datatype
      return lit
    }
  }
}
