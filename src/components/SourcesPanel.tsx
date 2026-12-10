import { useEffect, useState } from 'react'
import { normaliseDataUrl } from '@/links'
import { cacheClear } from '@/sources/cache'
import { localStore } from '@/sources/local'
import type { StoreStats } from '@/sources/localProtocol'
import { remoteSelect } from '@/sources/remote'
import {
  MAX_REMOTE_SOURCES,
  presetSource,
  SOURCE_COLOURS,
  type LookupKind,
  type PresetId,
  type SourceConfig,
} from '@/sources/types'

interface Props {
  sources: SourceConfig[]
  onChange: (sources: SourceConfig[]) => void
  language: string
}

export function useStoreStats(): StoreStats {
  const [stats, setStats] = useState(localStore.stats)
  useEffect(() => localStore.subscribe(setStats), [])
  return stats
}

/** Loads the bundled example into the local store, resolving the path against the page. */
export function loadExampleData(path: string, language: string, progress?: (m: string) => void): Promise<StoreStats> {
  return localStore.load({ url: new URL(path, document.baseURI).href }, language, progress)
}

export default function SourcesPanel({ sources, onChange, language }: Props) {
  const local = sources.find(s => s.kind === 'local')!
  const remotes = sources.filter(s => s.kind === 'remote')
  const [preset, setPreset] = useState<PresetId>('generic')
  const set = (id: string, patch: Partial<SourceConfig>) => onChange(sources.map(s => (s.id === id ? { ...s, ...patch } : s)))

  const addRemote = () => {
    const used = new Set(remotes.map(r => r.colour))
    const colour = SOURCE_COLOURS.find(c => !used.has(c)) ?? SOURCE_COLOURS[remotes.length % SOURCE_COLOURS.length]
    const taken = new Set(sources.map(s => s.id))
    let id: string = preset === 'generic' ? 'endpoint' : preset
    for (let n = 2; taken.has(id); n += 1) id = `${preset === 'generic' ? 'endpoint' : preset}-${n}`
    onChange([...sources, presetSource(preset, id, colour)])
  }

  return (
    <div className="sources">
      <LocalCard source={local} onChange={patch => set(local.id, patch)} language={language} />
      <h3 className="section-title">
        SPARQL endpoints{' '}
        <span className="muted">
          {remotes.length}/{MAX_REMOTE_SOURCES}
        </span>
      </h3>
      {remotes.map(r => (
        <RemoteCard
          key={r.id}
          source={r}
          onChange={patch => set(r.id, patch)}
          onRemove={() => onChange(sources.filter(s => s.id !== r.id))}
        />
      ))}
      <div className="add-source">
        <select value={preset} onChange={e => setPreset(e.target.value as PresetId)} aria-label="Preset for the new endpoint">
          <option value="generic">Any SPARQL endpoint</option>
          <option value="dbpedia">DBpedia</option>
          <option value="wikidata">Wikidata</option>
        </select>
        <button onClick={addRemote} disabled={remotes.length >= MAX_REMOTE_SOURCES}>
          Add endpoint
        </button>
      </div>
      <p className="muted small">
        Endpoints are queried straight from this page, so each must allow cross-origin requests (CORS). DBpedia and
        Wikidata do. Answers are cached in this browser for a week.{' '}
        <button className="link" onClick={() => void cacheClear()}>
          Clear the cache
        </button>
      </p>
    </div>
  )
}

function LocalCard({ source, onChange, language }: { source: SourceConfig; onChange: (p: Partial<SourceConfig>) => void; language: string }) {
  const stats = useStoreStats()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [url, setUrl] = useState('')
  const [text, setText] = useState('')
  const [drag, setDrag] = useState(false)

  const run = async (work: () => Promise<unknown>) => {
    setError(null)
    setBusy('Starting the store')
    try {
      await work()
      onChange({ enabled: true })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }
  const loadFiles = (files: FileList | null) => {
    if (files?.length) void run(() => localStore.load({ files: [...files] }, language, setBusy))
  }

  return (
    <div className={'source-card' + (source.enabled ? '' : ' disabled')}>
      <div className="source-head">
        <label className="source-enable">
          <input type="checkbox" checked={source.enabled} onChange={e => onChange({ enabled: e.target.checked })} />
          <span className="dot" style={{ background: source.colour }} />
          <strong>Local store</strong>
        </label>
        <span className="muted small">HOLOS (SemOps System), in this browser</span>
      </div>
      <div className="store-stats">
        {stats.size ? (
          <>
            {stats.size.toLocaleString()} triples · {stats.indexed.toLocaleString()} resources indexed
            {stats.files.length > 0 && (
              <ul>
                {stats.files.map((f, i) => (
                  <li key={i}>
                    {f.name.split('/').pop()} — {f.quads.toLocaleString()} triples in {f.ms} ms
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <span className="muted">Empty. Load RDF to search your own data alongside the endpoints, or on its own.</span>
        )}
      </div>
      <div
        className={'drop' + (drag ? ' over' : '')}
        onDragOver={e => {
          e.preventDefault()
          setDrag(true)
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={e => {
          e.preventDefault()
          setDrag(false)
          loadFiles(e.dataTransfer.files)
        }}
      >
        <label className="file-pick">
          <input
            type="file"
            multiple
            accept=".ttl,.nt,.nq,.trig,.rdf,.owl,.xml,.n3,.gz"
            onChange={e => {
              loadFiles(e.target.files)
              e.target.value = ''
            }}
          />
          Choose files
        </label>
        <span className="muted small">or drop them here · Turtle, N-Triples, N-Quads, TriG, RDF/XML, N3, optionally .gz</span>
      </div>
      <div className="row">
        <input type="url" placeholder="https://… RDF file" value={url} onChange={e => setUrl(e.target.value)} />
        <button className="secondary" disabled={!url || !!busy} onClick={() => void run(() => localStore.load({ url: normaliseDataUrl(url) }, language, setBusy))}>
          Load URL
        </button>
      </div>
      <details>
        <summary className="small">Paste RDF</summary>
        <textarea rows={5} value={text} onChange={e => setText(e.target.value)} placeholder="@prefix ex: <https://example.org/> . …" />
        <button
          className="secondary"
          disabled={!text.trim() || !!busy}
          onClick={() => void run(() => localStore.load({ text, name: 'pasted.ttl', format: 'turtle' }, language, setBusy))}
        >
          Load Turtle
        </button>
      </details>
      <div className="row">
        <button className="secondary" disabled={!!busy} onClick={() => void run(() => loadExampleData('examples/middlemarch.ttl', language, setBusy))}>
          Load the Middlemarch example
        </button>
        <button className="danger" disabled={!stats.size || !!busy} onClick={() => void run(() => localStore.clear())}>
          Empty the store
        </button>
      </div>
      {busy && <div className="muted small busy-line">{busy}…</div>}
      {error && <div className="error-line">{error}</div>}
    </div>
  )
}

const lines = (v: string[]) => v.join('\n')
const unlines = (v: string) =>
  v
    .split(/\s+/)
    .map(s => s.trim())
    .filter(Boolean)

function RemoteCard({ source, onChange, onRemove }: { source: SourceConfig; onChange: (p: Partial<SourceConfig>) => void; onRemove: () => void }) {
  const [test, setTest] = useState<string | null>(null)
  const runTest = async () => {
    setTest('testing…')
    const started = performance.now()
    try {
      // The comment makes each test a new query, so the cache cannot answer for the endpoint.
      const query = `SELECT ?s WHERE { ?s ?p ?o } LIMIT 1 # connection test ${Date.now()}`
      await remoteSelect({ ...source, timeoutMs: 15_000 }, query, AbortSignal.timeout(15_000))
      setTest(`answered in ${Math.round(performance.now() - started)} ms`)
    } catch (e) {
      setTest(e instanceof Error ? e.message : String(e))
    }
  }
  return (
    <div className={'source-card' + (source.enabled ? '' : ' disabled')}>
      <div className="source-head">
        <label className="source-enable">
          <input type="checkbox" checked={source.enabled} onChange={e => onChange({ enabled: e.target.checked })} />
          <input
            type="color"
            className="colour"
            value={source.colour}
            onChange={e => onChange({ colour: e.target.value })}
            aria-label="Colour for this source"
          />
        </label>
        <input className="source-name" type="text" value={source.name} onChange={e => onChange({ name: e.target.value })} aria-label="Name" />
        <button className="danger icon" onClick={onRemove} title="Remove this endpoint" aria-label="Remove this endpoint">
          ×
        </button>
      </div>
      <input
        type="url"
        className="wide"
        value={source.endpoint}
        placeholder="https://…/sparql"
        onChange={e => onChange({ endpoint: e.target.value.trim() })}
        aria-label="Endpoint URL"
      />
      <div className="row">
        <button className="secondary" onClick={() => void runTest()} disabled={!source.endpoint}>
          Test
        </button>
        {test && <span className="small muted test-result">{test}</span>}
      </div>
      <details className="advanced">
        <summary className="small">Settings</summary>
        <div className="grid">
          <label>
            Method
            <select value={source.method} onChange={e => onChange({ method: e.target.value as SourceConfig['method'] })}>
              <option value="auto">GET when short, else POST</option>
              <option value="GET">GET</option>
              <option value="POST">POST</option>
            </select>
          </label>
          <label>
            Parallel requests
            <input type="number" min={1} max={8} value={source.concurrency} onChange={e => onChange({ concurrency: Number(e.target.value) || 1 })} />
          </label>
          <label>
            Timeout (s)
            <input type="number" min={5} max={300} value={Math.round(source.timeoutMs / 1000)} onChange={e => onChange({ timeoutMs: (Number(e.target.value) || 30) * 1000 })} />
          </label>
          <label>
            Label language
            <input type="text" value={source.language} onChange={e => onChange({ language: e.target.value.trim() })} />
          </label>
          <label>
            Autocomplete
            <select value={source.lookup} onChange={e => onChange({ lookup: e.target.value as LookupKind })}>
              <option value="sparql">SPARQL CONTAINS on labels</option>
              <option value="virtuoso">Virtuoso full-text (bif:contains)</option>
              <option value="wikipedia">Wikipedia titles → DBpedia</option>
              <option value="wikidata">Wikidata entity search</option>
            </select>
          </label>
          <label>
            Default graph
            <input type="text" value={source.defaultGraph} onChange={e => onChange({ defaultGraph: e.target.value.trim() })} />
          </label>
          <label className="span">
            Ignored link types (one IRI per line)
            <textarea rows={4} value={lines(source.ignoredPredicates)} onChange={e => onChange({ ignoredPredicates: unlines(e.target.value) })} />
          </label>
          <label className="span">
            Only follow link types in these namespaces (empty: all)
            <textarea rows={2} value={lines(source.predicateNamespaces)} onChange={e => onChange({ predicateNamespaces: unlines(e.target.value) })} />
          </label>
          <label className="span">
            Label properties
            <textarea rows={2} value={lines(source.labelPredicates)} onChange={e => onChange({ labelPredicates: unlines(e.target.value) })} />
          </label>
          <label>
            Type property
            <input type="text" value={source.typePredicate} onChange={e => onChange({ typePredicate: e.target.value.trim() })} />
          </label>
          <label>
            Subclass property
            <input type="text" value={source.subClassPredicate} onChange={e => onChange({ subClassPredicate: e.target.value.trim() })} />
          </label>
          <label className="span">
            Class namespaces (empty: all)
            <textarea rows={2} value={lines(source.classNamespaces)} onChange={e => onChange({ classNamespaces: unlines(e.target.value) })} />
          </label>
          <label className="span">
            Resource namespace, for owl:sameAs alignment of inputs from other sources
            <input type="text" value={source.resourceNamespace} onChange={e => onChange({ resourceNamespace: e.target.value.trim() })} />
          </label>
        </div>
      </details>
    </div>
  )
}
