import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import Header, { openGuide } from '@/components/Header'
import FilterTabs from '@/components/FilterTabs'
import InfoPanel from '@/components/InfoPanel'
import QueryLog from '@/components/QueryLog'
import SourcesPanel, { loadExampleData, useStoreStats } from '@/components/SourcesPanel'
import StatusPill from '@/components/StatusPill'
import TerminalInputs, { MAX_INPUTS, newDraft, settleDrafts, type Draft } from '@/components/TerminalInputs'
import { EXAMPLES, type Example } from '@/examples'
import GraphCanvas from '@/graph/GraphCanvas'
import { SearchEngine, type SearchSettings, type Terminal } from '@/search/engine'
import { countPathQueries } from '@/search/pathQueries'
import { configureCache } from '@/sources/cache'
import { localStore } from '@/sources/local'
import { MAX_REMOTE_SOURCES, presetSource, SOURCE_COLOURS, sourceForEndpoint, type SourceConfig } from '@/sources/types'
import { readLink, shareUrl, type LinkRequest } from '@/links'
import { compact, localName } from '@/rdf/terms'
import { loadSettings, loadSources, saveSettings, saveSources } from '@/state'
import './App.css'

const engine = new SearchEngine()
// `?debug` puts the engine and the local store on the console, for poking at them by hand.
if (new URLSearchParams(location.search).has('debug')) Object.assign(window, { relfinder: engine, relfinderStore: localStore })

type Tab = 'find' | 'sources' | 'log'

export default function App() {
  useSyncExternalStore(engine.model.subscribe, engine.model.getVersion)
  useSyncExternalStore(engine.subscribe, engine.getVersion)
  const model = engine.model
  const stats = useStoreStats()

  const [sources, setSources] = useState<SourceConfig[]>(loadSources)
  const [settings, setSettings] = useState<SearchSettings>(loadSettings)
  const [drafts, setDrafts] = useState<Draft[]>(() => [newDraft(), newDraft()])
  const [tab, setTab] = useState<Tab>('find')
  const [accumulate, setAccumulate] = useState(false)
  const [useCache, setUseCache] = useState(true)
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [side, setSide] = useState(380)

  useEffect(() => saveSources(sources), [sources])
  useEffect(() => saveSettings(settings), [settings])
  useEffect(() => configureCache({ enabled: useCache }), [useCache])
  useEffect(() => {
    if (!message) return
    const t = setTimeout(() => setMessage(null), 5000)
    return () => clearTimeout(t)
  }, [message])

  const colours = useMemo(() => new Map(sources.map(s => [s.id, s.colour])), [sources])
  const ready = sources.filter(s => s.enabled && (s.kind === 'local' ? stats.size > 0 : !!s.endpoint))
  const language = sources.find(s => s.kind === 'remote' && s.enabled)?.language || 'en'
  // An input given more than once is not a mistake: it asks for that node's ego network.
  const draftKeys = drafts.map(d => d.chosen?.iri ?? `\u0000${d.key}`)
  const distinct = new Set(draftKeys).size
  const repeated = new Set(draftKeys.filter((k, i) => draftKeys.indexOf(k) !== i)).size
  const queryCount = countPathQueries(distinct, settings.maxLength, settings.mode, Math.max(1, ready.length), repeated)

  const find = (o: { drafts?: Draft[]; sources?: SourceConfig[]; settings?: SearchSettings; accumulate?: boolean } = {}) => {
    const settled = settleDrafts(o.drafts ?? drafts)
    setDrafts(settled.drafts)
    if (!settled.ok) return
    const inputs: Terminal[] = []
    const ego = new Set<string>()
    for (const d of settled.drafts) {
      if (inputs.some(t => t.iri === d.chosen!.iri)) ego.add(d.chosen!.iri)
      else inputs.push(d.chosen!)
    }
    engine.search(inputs, o.sources ?? sources, o.settings ?? settings, o.accumulate ?? accumulate, [...ego])
    setTab('find')
  }

  /** Double-click, or the info panel's button: add a node's ego network to the graph. */
  const expand = (nodeId: string) => {
    const label = model.nodes.get(nodeId)?.label ?? nodeId
    if (engine.expand(nodeId, sources, settings)) setMessage(`Adding everything ${label} links to, and the links among those.`)
    else setMessage(`None of the sources that found ${label} is switched on.`)
  }

  const runExample = async (ex: Example) => {
    let next = sources.map(s => ({ ...s, enabled: ex.sources.includes(s.id) }))
    for (const id of ex.sources) {
      if (!next.some(s => s.id === id) && (id === 'dbpedia' || id === 'wikidata') && next.filter(s => s.kind === 'remote').length < 5) {
        const used = new Set(next.map(s => s.colour))
        next = [...next, presetSource(id, id, SOURCE_COLOURS.find(c => !used.has(c)) ?? SOURCE_COLOURS[0])]
      }
    }
    if (ex.data && !localStore.stats.files.some(f => f.name.endsWith(ex.data!.split('/').pop()!))) {
      setBusy('Loading the example data')
      try {
        await loadExampleData(ex.data, 'en', setBusy)
      } catch (e) {
        setBusy(null)
        setMessage(`Could not load the example data: ${e instanceof Error ? e.message : e}`)
        return
      }
      setBusy(null)
    }
    // An example brings its own list of link types to leave out, and no one else's.
    const nextSettings = { ...settings, ...ex.settings, ignoredLinks: ex.settings?.ignoredLinks ?? [] }
    const nextDrafts = ex.terminals.map(t => newDraft(t))
    setSources(next)
    setSettings(nextSettings)
    setDrafts(nextDrafts)
    find({ drafts: nextDrafts, sources: next, settings: nextSettings, accumulate: false })
  }

  /** Sets up, and usually starts, the search a link describes. The parameters are in links.ts. */
  const applyLink = async (link: LinkRequest) => {
    if (link.example) {
      const ex = EXAMPLES.find(e => e.id === link.example)
      if (ex) await runExample(ex)
      else setMessage(`There is no example called "${link.example}".`)
      return
    }
    let next = sources
    if (link.data.length || link.endpoints.length || link.sourceIds.length) {
      // The link says where to look, so only those sources are searched.
      next = next.map(s => ({ ...s, enabled: link.sourceIds.includes(s.id) || (s.kind === 'local' && link.data.length > 0) }))
      const skipped: string[] = []
      for (const ep of link.endpoints) {
        const existing = next.find(s => s.kind === 'remote' && s.endpoint === ep.url)
        if (existing) {
          next = next.map(s => (s === existing ? { ...s, enabled: true } : s))
        } else if (next.filter(s => s.kind === 'remote').length < MAX_REMOTE_SOURCES) {
          const used = new Set(next.map(s => s.colour))
          const taken = new Set(next.map(s => s.id))
          let id = 'link'
          for (let n = 2; taken.has(id); n += 1) id = `link-${n}`
          next = [...next, sourceForEndpoint(ep.url, ep.name, id, SOURCE_COLOURS.find(c => !used.has(c)) ?? SOURCE_COLOURS[0])]
        } else {
          skipped.push(ep.url)
        }
      }
      if (skipped.length) setMessage(`Five endpoints are already set up, so the link's ${skipped.join(', ')} was not added.`)
    }
    const nextSettings: SearchSettings = {
      ...settings,
      ...(link.maxLength ? { maxLength: link.maxLength } : {}),
      ...(link.mode ? { mode: link.mode } : {}),
      ...(link.limit ? { limit: link.limit } : {}),
      ...(link.egoLimit ? { egoLimit: link.egoLimit } : {}),
      ...(link.ignoredLinks.length ? { ignoredLinks: [...new Set([...settings.ignoredLinks, ...link.ignoredLinks])] } : {}),
    }
    setSources(next)
    setSettings(nextSettings)
    for (const url of link.data) {
      if (localStore.stats.files.some(f => f.name === url)) continue
      setBusy(`Loading ${url}`)
      try {
        await localStore.load({ url, format: link.format }, language, setBusy)
      } catch (e) {
        setBusy(null)
        setMessage(
          `Could not load ${url}: ${e instanceof Error ? e.message : e}. A file loaded by a link must be public, and its server ` +
            `must allow cross-origin requests (GitHub's raw files do).`,
        )
        return
      }
    }
    setBusy(null)
    // An input named only by IRI shows the name taken from the IRI until the data supplies one.
    const nextDrafts: Draft[] = link.terminals.map(t => ({
      ...newDraft(),
      text: t.label || localName(t.iri),
      chosen: { ...t, sourceId: t.sourceId || (link.data.length ? 'local' : '') },
    }))
    while (nextDrafts.length < 2) nextDrafts.push(newDraft())
    setDrafts(nextDrafts)
    if ((link.run ?? true) && link.terminals.length >= 2) {
      find({ drafts: nextDrafts, sources: next, settings: nextSettings, accumulate: false })
    } else if (link.data.length) {
      setTab('find')
      setMessage(`Loaded ${localStore.stats.size.toLocaleString()} triples. Choose two or more things to relate.`)
    }
  }

  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    const link = readLink(location.search, location.hash)
    if (link) void applyLink(link)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Inputs given only by IRI take their real names once the data supplies them.
  useEffect(() => {
    if (!drafts.some(d => d.chosen && !d.chosen.label)) return
    let changed = false
    const next = drafts.map(d => {
      const node = d.chosen && !d.chosen.label ? model.nodes.get(d.chosen.iri) : undefined
      if (!d.chosen || !node?.labelFromData) return d
      changed = true
      return { ...d, text: node.label, chosen: { ...d.chosen, label: node.label } }
    })
    if (changed) setDrafts(next)
  })

  const excludeLink = (iri: string) => {
    setSettings({ ...settings, ignoredLinks: [...new Set([...settings.ignoredLinks, iri])] })
    model.setFacetVisible('link', iri, false)
    setMessage(`${model.predicateLabel(iri)} is hidden, and left out of future searches (see Search settings).`)
  }
  const excludeNode = (iri: string) => {
    setSettings({ ...settings, ignoredNodes: [...new Set([...settings.ignoredNodes, iri])] })
    model.setNodeHidden(iri, true)
    setMessage(`${model.nodes.get(iri)?.label ?? iri} is hidden, and future searches will not pass through it.`)
  }
  const addInput = (iri: string, label: string, sourceId: string) => {
    if (drafts.some(d => d.chosen?.iri === iri)) return
    const empty = drafts.findIndex(d => !d.text.trim())
    const draft = newDraft({ iri, label, sourceId })
    if (empty >= 0) setDrafts(drafts.map((d, i) => (i === empty ? draft : d)))
    else if (drafts.length < MAX_INPUTS) setDrafts([...drafts, draft])
    setMessage(`${label} added as an input. Find relations again, ticking "add to the graph" to keep these results.`)
  }
  const copyLink = async () => {
    const terms = drafts.map(d => d.chosen).filter((t): t is NonNullable<typeof t> => !!t)
    const local = sources.find(s => s.kind === 'local')
    const isUrl = (name: string) => /^https?:\/\//i.test(name)
    const files = local?.enabled ? localStore.stats.files.map(f => f.name) : []
    const url = shareUrl(
      location.origin + location.pathname,
      terms,
      sources.filter(s => s.kind === 'remote' && s.enabled),
      files.filter(isUrl),
      settings,
    )
    const note = files.some(n => !isUrl(n)) ? ' Data loaded from files on this computer cannot travel in a link.' : ''
    try {
      await navigator.clipboard.writeText(url)
      setMessage('Link to this search copied.' + note)
    } catch {
      setMessage(url + note)
    }
  }

  const gutter = useRef<{ x: number; w: number } | null>(null)
  // The selected node's picture is drawn here, below the scrolling panel, so it stays in view.
  const [pictureSlot, setPictureSlot] = useState<HTMLDivElement | null>(null)

  return (
    <div className="app">
      <Header />
      <main className="app-main" style={{ ['--side' as string]: side + 'px' }}>
        <aside className="side">
          <nav className="side-tabs" role="tablist">
            {(['find', 'sources', 'log'] as Tab[]).map(t => (
              <button key={t} role="tab" aria-selected={tab === t} className={'side-tab' + (tab === t ? ' active' : '')} onClick={() => setTab(t)}>
                {t === 'find' ? 'Find' : t === 'sources' ? `Sources (${ready.length})` : `Log${engine.status.failed ? ` · ${engine.status.failed} failed` : ''}`}
              </button>
            ))}
          </nav>
          <div className="side-body">
            {tab === 'find' && (
              <>
                <TerminalInputs drafts={drafts} onChange={setDrafts} sources={sources} colours={colours} onSubmit={() => find()} />
                <div className="find-controls">
                  <label className="jumps">
                    <span>Maximum links between inputs</span>
                    <input
                      type="range"
                      min={1}
                      max={6}
                      value={settings.maxLength}
                      onChange={e => setSettings({ ...settings, maxLength: Number(e.target.value) })}
                    />
                    <output>{settings.maxLength}</output>
                  </label>
                  <div className={'estimate' + (queryCount > 120 ? ' heavy' : '')}>
                    {queryCount} {repeated ? 'queries' : 'path queries'} to {ready.length || 'no'} source{ready.length === 1 ? '' : 's'}
                    {repeated > 0 && ` · ego network of ${repeated === 1 ? 'the repeated input' : `${repeated} repeated inputs`}`}
                    {ready.length === 0 && ' — enable one under Sources'}
                    {queryCount > 120 && ' · long paths are slow on public endpoints'}
                  </div>
                  <div className="row">
                    {engine.status.searching ? (
                      <button className="primary danger-solid" onClick={() => engine.stop()}>
                        Stop
                      </button>
                    ) : (
                      <button className="primary" onClick={() => find()} disabled={!ready.length}>
                        Find relations
                      </button>
                    )}
                    <label className="small" title="Keep the current graph and add the new results to it, as the original did when you answered No to clearing">
                      <input type="checkbox" checked={accumulate} onChange={e => setAccumulate(e.target.checked)} /> add to the graph
                    </label>
                    <button className="link small" onClick={() => void copyLink()} title="Copy a link that repeats this search">
                      Copy link
                    </button>
                  </div>
                  <details className="settings">
                    <summary>Search settings</summary>
                    <fieldset>
                      <legend>Path shapes</legend>
                      <label>
                        <input type="radio" checked={settings.mode === 'relfinder'} onChange={() => setSettings({ ...settings, mode: 'relfinder' })} />{' '}
                        As the original: the direction changes at most once (2n shapes)
                      </label>
                      <label>
                        <input type="radio" checked={settings.mode === 'all'} onChange={() => setSettings({ ...settings, mode: 'all' })} />{' '}
                        Every direction pattern (2<sup>n</sup> shapes)
                      </label>
                    </fieldset>
                    <label className="inline">
                      Results per query
                      <input
                        type="number"
                        min={1}
                        max={1000}
                        value={settings.limit}
                        onChange={e => setSettings({ ...settings, limit: Math.max(1, Math.min(1000, Number(e.target.value) || 10)) })}
                      />
                    </label>
                    <label>
                      <input type="checkbox" checked={settings.avoidCycles} onChange={e => setSettings({ ...settings, avoidCycles: e.target.checked })} /> Avoid
                      cycles (no resource twice on a path)
                    </label>
                    <label>
                      <input type="checkbox" checked={settings.allowLiterals} onChange={e => setSettings({ ...settings, allowLiterals: e.target.checked })} /> Let
                      paths meet at a shared value (a date, a name)
                    </label>
                    <label className="inline">
                      Hide new link types after
                      <input
                        type="number"
                        min={0}
                        max={100000}
                        value={settings.autoHideAfter}
                        onChange={e => setSettings({ ...settings, autoHideAfter: Math.max(0, Number(e.target.value) || 0) })}
                      />
                      paths (0: never)
                    </label>
                    <label className="inline" title="For an input given twice, or a node you double-click: the most things it links to, per source">
                      Neighbours in an ego network
                      <input
                        type="number"
                        min={1}
                        max={2000}
                        value={settings.egoLimit}
                        onChange={e => setSettings({ ...settings, egoLimit: Math.max(1, Math.min(2000, Number(e.target.value) || 100)) })}
                      />
                    </label>
                    <label>
                      <input type="checkbox" checked={useCache} onChange={e => setUseCache(e.target.checked)} /> Use cached answers
                    </label>
                    {settings.ignoredLinks.length > 0 && (
                      <div className="ignored">
                        <span className="small">Never follow:</span>
                        {settings.ignoredLinks.map(iri => (
                          <span key={iri} className="chip" title={iri}>
                            {model.predicateLabels.get(iri) ?? compact(iri) ?? iri}
                            <button
                              className="link"
                              aria-label="Remove"
                              onClick={() => setSettings({ ...settings, ignoredLinks: settings.ignoredLinks.filter(x => x !== iri) })}
                            >
                              ×
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                    {settings.ignoredNodes.length > 0 && (
                      <div className="ignored">
                        <span className="small">Never pass through:</span>
                        {settings.ignoredNodes.map(iri => (
                          <span key={iri} className="chip">
                            {model.nodes.get(iri)?.label ?? iri}
                            <button
                              className="link"
                              aria-label="Remove"
                              onClick={() => setSettings({ ...settings, ignoredNodes: settings.ignoredNodes.filter(x => x !== iri) })}
                            >
                              ×
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </details>
                  <details className="examples" open={model.paths.length === 0 && !engine.status.searching}>
                    <summary>Examples</summary>
                    <ul>
                      {EXAMPLES.map(ex => (
                        <li key={ex.id}>
                          <button className="link" onClick={() => void runExample(ex)}>
                            {ex.title}
                          </button>
                          <span className="muted small">{ex.note}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                  {busy && <div className="muted small busy-line">{busy}…</div>}
                </div>
                {(model.paths.length > 0 || engine.status.searching) && <FilterTabs model={model} colours={colours} onExcludeLink={excludeLink} />}
                <InfoPanel
                  engine={engine}
                  colours={colours}
                  language={language}
                  onAddInput={addInput}
                  onExcludeNode={excludeNode}
                  onExcludeLink={excludeLink}
                  onExpand={expand}
                  pictureSlot={pictureSlot}
                />
              </>
            )}
            {tab === 'sources' && <SourcesPanel sources={sources} onChange={setSources} language={language} />}
            {tab === 'log' && <QueryLog engine={engine} colours={colours} />}
          </div>
          <div className="side-picture" ref={setPictureSlot} />
        </aside>
        <div
          className="gutter"
          role="separator"
          aria-orientation="vertical"
          onPointerDown={e => {
            e.currentTarget.setPointerCapture(e.pointerId)
            gutter.current = { x: e.clientX, w: side }
          }}
          onPointerMove={e => {
            if (gutter.current) setSide(Math.max(280, Math.min(720, gutter.current.w + e.clientX - gutter.current.x)))
          }}
          onPointerUp={() => (gutter.current = null)}
        />
        <section className="graph-area">
          <GraphCanvas
            engine={engine}
            sourceColours={colours}
            showSources={ready.length > 1 || model.facets.source.size > 1}
            onExpand={expand}
          />
          <StatusPill engine={engine} onOpenLog={() => setTab('log')} />
          {message && (
            <div className="toast" role="status" onClick={() => setMessage(null)}>
              {message}
            </div>
          )}
          {model.paths.length === 0 && !engine.status.searching && (
            <div className="empty-hint">
              <p>
                <strong>Find how things are related.</strong> Choose two or more resources on the left, set how many links may lie between
                them, and press <em>Find relations</em>.
              </p>
              <p className="muted">
                Or try an example. The Middlemarch one runs entirely in this browser, on the HOLOS engine compiled to WebAssembly.
              </p>
              <p className="muted small credit-line">
                RelFinder was created by Philipp Heim, Sebastian Hellmann, Jens Lehmann, Steffen Lohmann and Timo Stegemann (2009). This is
                a new version for today’s browsers.{' '}
                <button className="link" onClick={() => openGuide()}>
                  How to use it, and credits
                </button>
              </p>
            </div>
          )}
        </section>
      </main>
    </div>
  )
}
