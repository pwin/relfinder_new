import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import PictureWindow from '@/components/PictureWindow'
import type { GraphModel } from '@/model/graphModel'
import { pictureUrl, pictureWidth } from '@/rdf/images'
import { compact, localName, type Term } from '@/rdf/terms'
import type { SearchEngine } from '@/search/engine'

interface Props {
  engine: SearchEngine
  colours: Map<string, string>
  language: string
  onAddInput: (iri: string, label: string, sourceId: string) => void
  onExcludeNode: (iri: string) => void
  onExcludeLink: (iri: string) => void
  /** Adds the node's ego network to the graph, as double-clicking it does. */
  onExpand: (nodeId: string) => void
  /** Where the selected node's picture goes: a slot pinned at the bottom of the side panel. */
  pictureSlot?: HTMLElement | null
}

const DESCRIPTIONS = [
  'http://dbpedia.org/ontology/abstract',
  'http://schema.org/description',
  'http://www.w3.org/2000/01/rdf-schema#comment',
  'http://purl.org/dc/terms/description',
  'http://www.w3.org/2004/02/skos/core#definition',
]
const IMAGES = [
  'http://dbpedia.org/ontology/thumbnail',
  'http://xmlns.com/foaf/0.1/depiction',
  'http://schema.org/image',
  'http://www.wikidata.org/prop/direct/P18',
]

/** The original's info box, plus the actions a found resource invites. */
export default function InfoPanel(props: Props) {
  const { engine } = props
  const model = engine.model
  const sel = model.selection
  if (!sel) {
    return (
      <section className="info info-empty">
        Click a resource to see what it is and highlight the paths through it. Double-click it to add everything it links to.
        Drag a resource to pin it; press P to let it go.
      </section>
    )
  }
  if (sel.kind === 'rel') return <RelInfo model={model} relId={sel.id} onExcludeLink={props.onExcludeLink} />
  return <NodeInfo {...props} nodeId={sel.id} />
}

function NodeInfo({ engine, colours, language, onAddInput, onExcludeNode, onExpand, pictureSlot, nodeId }: Props & { nodeId: string }) {
  const model = engine.model
  const node = model.nodes.get(nodeId)
  const [details, setDetails] = useState<{ sourceId: string; rows: { p: string; o: Term }[] }[] | null>(null)
  const [enlarged, setEnlarged] = useState(false)

  useEffect(() => {
    let live = true
    setDetails(null)
    setEnlarged(false)
    engine.details(nodeId).then(d => live && setDetails(d))
    return () => {
      live = false
    }
  }, [engine, nodeId])

  if (!node) return null
  const rows = details?.flatMap(d => d.rows) ?? []
  const pick = (preds: string[], kind: 'lit' | 'iri') => {
    for (const p of preds) {
      const matches = rows.filter(r => r.p === p && r.o.t === kind)
      const best =
        matches.find(r => r.o.t === 'lit' && language && r.o.lang?.toLowerCase().startsWith(language)) ??
        matches.find(r => r.o.t === 'lit' && !r.o.lang) ??
        matches[0]
      if (best) return best.o.v
    }
    return undefined
  }
  const description = pick(DESCRIPTIONS, 'lit')
  const image = pick(IMAGES, 'iri')
  // The picture fills the side panel's width, so it is fetched at about that width.
  const thumbWidth = pictureWidth(pictureSlot?.parentElement?.clientWidth ?? 380, devicePixelRatio)
  const picture = image && (
    <>
      <button className="side-picture-button" onClick={() => setEnlarged(true)} title="See it larger" aria-label={`Picture of ${node.label}: see it larger`}>
        <img src={pictureUrl(image, thumbWidth)} alt="" loading="lazy" referrerPolicy="no-referrer" />
      </button>
      <span className="side-picture-caption">{node.label}</span>
    </>
  )
  const visiblePaths = node.paths.filter(i => model.paths[i].visible).length
  const facts = rows
    .filter(r => r.o.t === 'lit' && !DESCRIPTIONS.includes(r.p) && (!r.o.lang || !language || r.o.lang.toLowerCase().startsWith(language)))
    .slice(0, 24)

  return (
    <section className="info">
      <div className="info-title">
        <h2>{node.label}</h2>
        {node.terminal >= 0 ? <span className="badge accent">input {node.terminal + 1}</span> : <span className="badge">found</span>}
      </div>
      {node.kind === 'iri' ? (
        <a className="info-iri" href={nodeId} target="_blank" rel="noreferrer noopener" title={nodeId}>
          {compact(nodeId) ?? nodeId}
        </a>
      ) : (
        <div className="info-iri muted">{node.kind === 'bnode' ? 'blank node' : 'literal'}</div>
      )}
      <dl className="info-facts">
        {node.classes.length > 0 && (
          <>
            <dt>Class</dt>
            <dd>{node.classes.map(c => model.classLabels.get(c) ?? localName(c)).join(', ')}</dd>
          </>
        )}
        {node.terminal < 0 && (
          <>
            <dt>Connects</dt>
            <dd>
              {node.reaches.size} of {model.terminals.length} inputs · on {visiblePaths}/{node.paths.length} paths
            </dd>
          </>
        )}
        <dt>Found in</dt>
        <dd>
          {[...node.sources].map(s => (
            <span key={s} className="source-chip">
              <span className="dot" style={{ background: colours.get(s) ?? 'var(--muted)' }} />
              {model.sourceLabels.get(s) ?? s}
            </span>
          ))}
          {node.terminal >= 0 && node.sources.size === 0 && <span className="muted">not yet</span>}
        </dd>
        {node.aliases.size > 0 && (
          <>
            <dt>Same as</dt>
            <dd>
              {[...node.aliases].map(a => (
                <a key={a} href={a} target="_blank" rel="noreferrer noopener" className="alias">
                  {compact(a) ?? a}
                </a>
              ))}
            </dd>
          </>
        )}
      </dl>
      <div className="info-actions">
        {node.kind === 'iri' && (
          <button className="secondary" onClick={() => onExpand(nodeId)} title="Add everything it links to, and the links among those (double-click)">
            Show its neighbours
          </button>
        )}
        {node.terminal < 0 && (
          <>
            <button className="secondary" onClick={() => model.setNodeHidden(nodeId, true)} title="Hide every path through it (Delete)">
              Hide
            </button>
            {node.kind === 'iri' && (
              <button className="secondary" onClick={() => onAddInput(nodeId, node.label, [...node.sources][0] ?? '')}>
                Add as input
              </button>
            )}
            {node.kind === 'iri' && (
              <button className="secondary" onClick={() => onExcludeNode(nodeId)} title="Never pass through it in future searches">
                Exclude from search
              </button>
            )}
          </>
        )}
      </div>
      {details === null && node.kind === 'iri' && <div className="muted small">Loading details…</div>}
      {picture && (pictureSlot ? createPortal(picture, pictureSlot) : <div className="side-picture">{picture}</div>)}
      {enlarged && image && <PictureWindow iri={image} title={node.label} onClose={() => setEnlarged(false)} />}
      {description && <p className="info-description">{description}</p>}
      {facts.length > 0 && (
        <details className="info-more">
          <summary>{facts.length} literal values</summary>
          <dl>
            {facts.map((f, i) => (
              <div key={i}>
                <dt title={f.p}>{compact(f.p) ?? localName(f.p)}</dt>
                <dd>{f.o.v}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </section>
  )
}

function RelInfo({ model, relId, onExcludeLink }: { model: GraphModel; relId: string; onExcludeLink: (iri: string) => void }) {
  const rel = model.rels.get(relId)
  if (!rel) return null
  const between = [...model.rels.values()].filter(
    r => r.visible && ((r.s === rel.s && r.o === rel.o) || (r.s === rel.o && r.o === rel.s)),
  )
  const name = (id: string) => model.nodes.get(id)?.label ?? id
  return (
    <section className="info">
      <div className="info-title">
        <h2>
          {name(rel.s)} · {name(rel.o)}
        </h2>
        <span className="badge">{between.length === 1 ? 'link' : `${between.length} links`}</span>
      </div>
      <ul className="rel-list">
        {between.map(r => (
          <li key={r.id}>
            <span>
              {name(r.s)} <strong title={r.p}>{model.predicateLabel(r.p)}</strong> {name(r.o)}
            </span>
            <span className="muted small">{compact(r.p) ?? r.p}</span>
            <span className="info-actions">
              <button className="secondary" onClick={() => model.setFacetVisible('link', r.p, false)}>
                Hide link type
              </button>
              <button className="secondary" onClick={() => onExcludeLink(r.p)}>
                Exclude from search
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
