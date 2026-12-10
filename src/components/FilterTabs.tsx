import { useState } from 'react'
import { EGO_LENGTH, type Facet, type FacetKind, type GraphModel } from '@/model/graphModel'
import { compact } from '@/rdf/terms'

interface Props {
  model: GraphModel
  colours: Map<string, string>
  /** "Exclude from search": the link type is added to the ignored predicates for next time. */
  onExcludeLink: (iri: string) => void
}

function prefixOf(iri: string): string {
  const c = compact(iri)
  if (c) return c.split(':')[0]
  try {
    return new URL(iri).host || iri
  } catch {
    return iri
  }
}

const TABS: { kind: FacetKind; label: string; head: string; unit: string }[] = [
  { kind: 'length', label: 'Length', head: 'links between inputs', unit: 'paths' },
  { kind: 'class', label: 'Class', head: 'class of resource', unit: 'resources' },
  { kind: 'link', label: 'Link', head: 'link type', unit: 'links' },
  { kind: 'connectivity', label: 'Connectivity', head: 'inputs it connects', unit: 'resources' },
  { kind: 'source', label: 'Source', head: 'found in', unit: 'paths' },
]

/**
 * The original's filter tabs: one row per value with "shown/total" and a visibility box, a
 * "Show all / Hide all" per tab, and picking a row tints the matching parts of the graph.
 * Source is new: with several endpoints, which one a path came from is a facet too.
 */
export default function FilterTabs({ model, colours, onExcludeLink }: Props) {
  const [tab, setTab] = useState<FacetKind>('link')
  const [query, setQuery] = useState('')
  const facets = model.facetList(tab)
  const current = TABS.find(t => t.kind === tab)!
  const anyHidden = facets.some(f => !f.visible)
  const q = query.trim().toLowerCase()
  const rows = q ? facets.filter(f => f.label.toLowerCase().includes(q) || f.id.toLowerCase().includes(q)) : facets
  const total = model.paths.length
  const shown = model.visiblePathCount

  // DBpedia has dbo:city and dbp:city, both labelled "city". The original merged them; here
  // they stay apart, so a shared label gets its prefix.
  const seen = new Map<string, number>()
  for (const f of facets) seen.set(f.label, (seen.get(f.label) ?? 0) + 1)
  const label = (f: Facet) => {
    if (tab === 'length' && f.id === EGO_LENGTH) return 'ego network (neighbours)'
    if (tab === 'length') return `${f.id} link${f.id === '1' ? '' : 's'}${f.id === '1' ? ', direct' : ` · ${Number(f.id) - 1} between`}`
    if (tab === 'connectivity' && f.id === '0') return 'no input (from a double-click)'
    if (tab === 'connectivity') return `${f.id} of ${model.terminals.length} inputs`
    if ((seen.get(f.label) ?? 0) > 1) return `${f.label} (${prefixOf(f.id)})`
    return f.label
  }

  return (
    <section className="filters" aria-label="Filters">
      <div className="filters-head">
        <strong>Filter by</strong>
        <span className="muted">
          paths {shown}/{total}
        </span>
      </div>
      <div className="tabs" role="tablist">
        {TABS.map(t => {
          const filtered = Array.from(model.facets[t.kind].values()).some(f => !f.visible)
          return (
            <button
              key={t.kind}
              role="tab"
              aria-selected={tab === t.kind}
              className={'tab' + (tab === t.kind ? ' active' : '') + (filtered ? ' filtered' : '')}
              onClick={() => {
                setTab(t.kind)
                setQuery('')
              }}
              title={filtered ? 'Some rows are hidden' : undefined}
            >
              {t.label}
            </button>
          )
        })}
      </div>
      <div className="facet-tools">
        {facets.length > 10 && (
          <input type="text" placeholder="Filter rows" value={query} onChange={e => setQuery(e.target.value)} />
        )}
        <button className="secondary" onClick={() => model.setFacetAll(tab, anyHidden)} disabled={!facets.length}>
          {anyHidden ? 'Show all' : 'Hide all'}
        </button>
      </div>
      <div className="facet-table" role="table">
        <div className="facet-row facet-header" role="row">
          <span role="columnheader">{current.head}</span>
          <span role="columnheader" title={`shown/total ${current.unit}`}>
            num
          </span>
          <span role="columnheader">vi</span>
        </div>
        {rows.length === 0 && <div className="facet-empty">{facets.length ? 'No rows match.' : 'Nothing yet.'}</div>}
        {rows.map(f => {
          const focused = model.focus?.kind === tab && model.focus.id === f.id
          return (
            <div
              key={f.id}
              role="row"
              className={'facet-row' + (focused ? ' focused' : '') + (f.visible ? '' : ' off')}
              onClick={() => model.setFocus(focused ? null : { kind: tab, id: f.id })}
              title={tab === 'link' || tab === 'class' ? (compact(f.id) ?? f.id) || undefined : undefined}
            >
              <span className="facet-label">
                {tab === 'source' && <span className="dot" style={{ background: colours.get(f.id) ?? 'var(--muted)' }} />}
                {label(f)}
                <span className="facet-actions" onClick={e => e.stopPropagation()}>
                  <button className="link" onClick={() => model.setFacetOnly(tab, f.id)} title="Show only this">
                    only
                  </button>
                  {tab === 'link' && (
                    <button className="link" onClick={() => onExcludeLink(f.id)} title="Leave this link type out of future searches">
                      exclude
                    </button>
                  )}
                </span>
              </span>
              <span className="facet-num">
                {f.shown}/{f.total}
              </span>
              <span className="facet-vi" onClick={e => e.stopPropagation()}>
                <input
                  type="checkbox"
                  checked={f.visible}
                  onChange={e => model.setFacetVisible(tab, f.id, e.target.checked)}
                  aria-label={`Show ${label(f)}`}
                />
              </span>
            </div>
          )
        })}
      </div>
    </section>
  )
}
