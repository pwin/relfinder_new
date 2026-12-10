import { useState } from 'react'
import type { LogEntry, SearchEngine } from '@/search/engine'

interface Props {
  engine: SearchEngine
  colours: Map<string, string>
}

const SHOWN = 300

/** The original's error log and SPARQL query tool in one: every query sent, how it went, and its text. */
export default function QueryLog({ engine, colours }: Props) {
  const [filter, setFilter] = useState<'all' | 'path' | 'failed'>('all')
  const [open, setOpen] = useState<number | null>(null)
  const all = engine.log
  const entries = all
    .filter(e => (filter === 'all' ? true : filter === 'failed' ? e.status === 'failed' : e.kind === 'path'))
    .slice(-SHOWN)
    .reverse()
  const failed = all.filter(e => e.status === 'failed').length
  const cached = all.filter(e => e.cached).length
  const done = all.filter(e => e.status === 'done')
  const ms = done.filter(e => !e.cached).map(e => e.ms ?? 0)
  const median = ms.length ? ms.slice().sort((a, b) => a - b)[Math.floor(ms.length / 2)] : 0

  return (
    <div className="log">
      <div className="log-summary">
        {all.length} queries · {done.length} answered ({cached} from cache) · {failed} failed · median {median} ms
      </div>
      <div className="log-filter" role="radiogroup">
        {(['all', 'path', 'failed'] as const).map(f => (
          <label key={f}>
            <input type="radio" checked={filter === f} onChange={() => setFilter(f)} /> {f === 'path' ? 'path queries' : f}
          </label>
        ))}
      </div>
      {entries.length === 0 && <p className="muted small">No queries yet.</p>}
      <ul className="log-list">
        {entries.map(e => (
          <Entry key={e.id} e={e} colour={colours.get(e.sourceId)} open={open === e.id} toggle={() => setOpen(open === e.id ? null : e.id)} />
        ))}
      </ul>
    </div>
  )
}

function Entry({ e, colour, open, toggle }: { e: LogEntry; colour?: string; open: boolean; toggle: () => void }) {
  return (
    <li className={'log-entry ' + e.status}>
      <button className="log-line" onClick={toggle} aria-expanded={open}>
        <span className="dot" style={{ background: colour ?? 'var(--muted)' }} />
        <span className="log-kind">{e.kind}</span>
        <span className="log-title">{e.title}</span>
        <span className="log-meta">
          {e.status === 'done'
            ? `${e.rows} rows${e.added ? ` · +${e.added}` : ''} · ${e.cached ? 'cache' : `${e.ms} ms`}`
            : e.status === 'failed'
              ? 'failed'
              : e.status}
        </span>
      </button>
      {open && (
        <div className="log-detail">
          {e.error && <div className="error-line">{e.error}</div>}
          <pre>{e.query}</pre>
          <button className="secondary" onClick={() => void navigator.clipboard?.writeText(e.query)}>
            Copy query
          </button>
        </div>
      )}
    </li>
  )
}
