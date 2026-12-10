/// <reference lib="webworker" />
import * as glue from 'semops-wasm/semops_wasm_bg.js'
import wasmUrl from 'semops-wasm/semops_wasm_bg.wasm?url'
import { localName, type Rows, type Term } from '@/rdf/terms'
import { fromHolosSelect } from './holosRows'
import type { WorkerRequest, WorkerResponse } from './localProtocol'

/**
 * The local store: HOLOS, the triplestore and SPARQL engine in SemOps System, in a worker.
 * `semops-wasm` is SemOps System's WebAssembly build; it replaced `holos-wasm` when HOLOS
 * moved into SemOps System, and is the same engine the Turtle Editor Viewer and Kinfold run.
 *
 * In a worker so that loading a large file, building the search index and answering path
 * queries never hold up the page: the graph keeps animating and the inputs keep responding
 * while the engine works. The engine itself is single-threaded on this target, so requests
 * are answered one at a time, in order; the scheduler on the page side sends one at a time
 * for that reason, which is also what lets a cancelled search drop its queued queries.
 */

declare const self: DedicatedWorkerGlobalScope

type HolosStore = InstanceType<typeof glue.Store>

let ready: Promise<void> | undefined
let store: HolosStore | undefined
let index: Entry[] = []
const loaded: { name: string; quads: number; ms: number }[] = []

interface Entry {
  iri: string
  label: string
  hay: string
}

const LABELS = [
  'http://www.w3.org/2000/01/rdf-schema#label',
  'http://www.w3.org/2004/02/skos/core#prefLabel',
  'http://xmlns.com/foaf/0.1/name',
  'http://schema.org/name',
  'http://purl.org/dc/terms/title',
  'http://purl.org/dc/elements/1.1/title',
]

function engine(): Promise<void> {
  ready ??= (async () => {
    const imports = { './semops_wasm_bg.js': glue as unknown as WebAssembly.ModuleImports }
    let instance: WebAssembly.Instance
    try {
      // Compiles while it downloads. Needs the server to say application/wasm.
      instance = (await WebAssembly.instantiateStreaming(fetch(wasmUrl), imports)).instance
    } catch {
      const bytes = await (await fetch(wasmUrl)).arrayBuffer()
      instance = (await WebAssembly.instantiate(bytes, imports)).instance
    }
    glue.__wbg_set_wasm(instance.exports)
    const start = instance.exports.__wbindgen_start
    if (typeof start === 'function') start()
    store = new glue.Store()
  })().catch(error => {
    ready = undefined
    throw error
  })
  return ready
}

const FORMATS: Record<string, string> = {
  ttl: 'turtle',
  turtle: 'turtle',
  nt: 'ntriples',
  nq: 'nquads',
  trig: 'trig',
  rdf: 'rdfxml',
  owl: 'rdfxml',
  xml: 'rdfxml',
  n3: 'n3',
}

export function formatFor(name: string): { format: string; gzip: boolean } {
  const lower = name.toLowerCase().replace(/[?#].*$/, '')
  const gzip = lower.endsWith('.gz')
  const ext = (gzip ? lower.slice(0, -3) : lower).split('.').pop() ?? ''
  return { format: FORMATS[ext] ?? 'turtle', gzip }
}

async function readText(body: Blob | Response, gzip: boolean): Promise<string> {
  const stream = body instanceof Blob ? body.stream() : body.body
  if (!stream) return ''
  if (!gzip) return body instanceof Blob ? body.text() : (body as Response).text()
  return new Response(stream.pipeThrough(new DecompressionStream('gzip'))).text()
}

function select(query: string): Rows {
  return fromHolosSelect(store!.query(query, undefined))
}

/** Every labelled resource and every subject IRI, for the search box. */
function rebuildIndex(language: string): void {
  const labels = new Map<string, { label: string; score: number }>()
  const values = LABELS.map(l => `<${l}>`).join(' ')
  const { rows } = select(`SELECT ?s ?l WHERE { VALUES ?p { ${values} } ?s ?p ?l . FILTER(isIRI(?s) && isLiteral(?l)) }`)
  for (const row of rows) {
    const s = row.s.v
    const l = row.l as Extract<Term, { t: 'lit' }>
    const score = !l.lang ? 1 : language && l.lang.toLowerCase().startsWith(language.toLowerCase()) ? 2 : 0
    const prev = labels.get(s)
    if (!prev || score > prev.score) labels.set(s, { label: l.v, score })
  }
  const entries = new Map<string, Entry>()
  for (const [iri, { label }] of labels) entries.set(iri, { iri, label, hay: (label + ' ' + localName(iri)).toLowerCase() })
  for (const row of select('SELECT DISTINCT ?s WHERE { ?s ?p ?o . FILTER(isIRI(?s)) }').rows) {
    const iri = row.s.v
    if (!entries.has(iri)) {
      const name = localName(iri)
      entries.set(iri, { iri, label: name, hay: name.toLowerCase() + ' ' + iri.toLowerCase() })
    }
  }
  index = Array.from(entries.values())
}

function lookup(text: string, limit: number): { iri: string; label: string }[] {
  const q = text.trim().toLowerCase()
  if (!q) return []
  const words = q.split(/\s+/)
  const scored: { e: Entry; score: number }[] = []
  for (const e of index) {
    let all = true
    for (const w of words) {
      if (!e.hay.includes(w)) {
        all = false
        break
      }
    }
    if (!all) continue
    const label = e.label.toLowerCase()
    const score = label === q ? 0 : label.startsWith(q) ? 1 : words.every(w => label.includes(' ' + w) || label.startsWith(w)) ? 2 : 3
    scored.push({ e, score })
  }
  scored.sort((a, b) => a.score - b.score || a.e.label.length - b.e.label.length)
  return scored.slice(0, limit).map(({ e }) => ({ iri: e.iri, label: e.label }))
}

async function handle(req: WorkerRequest): Promise<unknown> {
  await engine()
  switch (req.op) {
    case 'load': {
      const items: { name: string; text: Promise<string>; base?: string }[] = []
      for (const file of req.files ?? []) {
        items.push({ name: file.name, text: readText(file, formatFor(file.name).gzip) })
      }
      if (req.url) {
        const response = await fetch(req.url)
        if (!response.ok) throw new Error(`HTTP ${response.status} for ${req.url}`)
        items.push({ name: req.url, text: readText(response, formatFor(req.url).gzip), base: req.url })
      }
      if (req.text) items.push({ name: req.name ?? 'pasted text', text: Promise.resolve(req.text) })
      let added = 0
      for (const item of items) {
        const started = performance.now()
        post({ id: req.id, progress: `Parsing ${item.name}` })
        const format = req.format ?? formatFor(item.name).format
        const base = item.base ?? 'file:///' + encodeURIComponent(item.name)
        const n = store!.load(await item.text, format, base)
        added += n
        loaded.push({ name: item.name, quads: n, ms: Math.round(performance.now() - started) })
      }
      post({ id: req.id, progress: 'Indexing labels' })
      rebuildIndex(req.language ?? 'en')
      return { added, size: store!.size, files: loaded.slice(), indexed: index.length }
    }
    case 'select':
      return select(req.query)
    case 'lookup':
      return lookup(req.text, req.limit)
    case 'clear':
      store!.free()
      store = new glue.Store()
      index = []
      loaded.length = 0
      return { size: 0 }
    case 'stats':
      return { size: store!.size, dictionarySize: store!.dictionarySize, files: loaded.slice(), indexed: index.length }
  }
}

function post(message: WorkerResponse): void {
  self.postMessage(message)
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data
  try {
    post({ id: req.id, ok: true, result: await handle(req) })
  } catch (error) {
    post({ id: req.id, ok: false, error: error instanceof Error ? error.message : String(error) })
  }
}
