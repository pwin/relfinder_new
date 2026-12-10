import { useEffect, useRef, useState } from 'react'
import { compact } from '@/rdf/terms'
import type { Terminal } from '@/search/engine'
import { directInput, lookup, type Suggestion } from '@/sources/lookup'
import type { SourceConfig } from '@/sources/types'

export interface Draft {
  key: number
  text: string
  chosen?: Terminal
  /** The last suggestions shown, for settling a typed name without a click. */
  suggestions?: Suggestion[]
  error?: string
}

export const MIN_INPUTS = 2
export const MAX_INPUTS = 10

interface Props {
  drafts: Draft[]
  onChange: (drafts: Draft[]) => void
  sources: SourceConfig[]
  colours: Map<string, string>
  onSubmit: () => void
}

let keySeq = 100
export const newDraft = (t?: Terminal): Draft => ({ key: (keySeq += 1), text: t?.label ?? '', chosen: t })

/**
 * The inputs to relate. Two at least, as in the original, and more on request; every pair is
 * searched.
 */
/** The number (from 1) of the first earlier input with the same resource, if any. */
function repeatOf(drafts: Draft[], i: number): number | undefined {
  const iri = drafts[i].chosen?.iri
  if (!iri) return undefined
  const first = drafts.findIndex(d => d.chosen?.iri === iri)
  return first < i ? first + 1 : undefined
}

export default function TerminalInputs({ drafts, onChange, sources, colours, onSubmit }: Props) {
  const update = (i: number, d: Partial<Draft>) => onChange(drafts.map((x, j) => (j === i ? { ...x, ...d } : x)))
  return (
    <div className="terminals">
      {drafts.map((d, i) => (
        <TerminalField
          key={d.key}
          index={i}
          draft={d}
          repeatOf={repeatOf(drafts, i)}
          sources={sources}
          colours={colours}
          onChange={patch => update(i, patch)}
          onRemove={drafts.length > MIN_INPUTS ? () => onChange(drafts.filter((_, j) => j !== i)) : undefined}
          onSubmit={onSubmit}
        />
      ))}
      <div className="terminals-actions">
        <button className="secondary" disabled={drafts.length >= MAX_INPUTS} onClick={() => onChange([...drafts, newDraft()])}>
          + Add input
        </button>
        <button className="link" onClick={() => onChange([newDraft(), newDraft()])}>
          Clear inputs
        </button>
      </div>
    </div>
  )
}

interface FieldProps {
  index: number
  draft: Draft
  /** The number of an earlier input naming the same resource, if there is one. */
  repeatOf?: number
  sources: SourceConfig[]
  colours: Map<string, string>
  onChange: (patch: Partial<Draft>) => void
  onRemove?: () => void
  onSubmit: () => void
}

function TerminalField({ index, draft, repeatOf, sources, colours, onChange, onRemove, onSubmit }: FieldProps) {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<Suggestion[]>([])
  const [busy, setBusy] = useState(0)
  const [active, setActive] = useState(0)
  const [errors, setErrors] = useState<string[]>([])
  const abortRef = useRef<AbortController | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  useEffect(() => () => abortRef.current?.abort(), [])

  const search = (text: string) => {
    abortRef.current?.abort()
    clearTimeout(timerRef.current)
    const direct = directInput(text)
    if (direct) {
      setItems([direct])
      setOpen(true)
      return
    }
    if (text.trim().length < 2) {
      setItems([])
      setOpen(false)
      return
    }
    // The original waited for two characters and a pause; so does this.
    timerRef.current = setTimeout(() => {
      const ctrl = new AbortController()
      abortRef.current = ctrl
      const ready = sources.filter(s => s.enabled && (s.kind === 'local' || s.endpoint))
      setBusy(ready.length)
      setErrors([])
      const collected: Suggestion[][] = ready.map(() => [])
      ready.forEach((source, i) => {
        lookup(source, text, ctrl.signal)
          .then(found => {
            if (ctrl.signal.aborted) return
            collected[i] = found
            const merged = collected.flat()
            setItems(merged)
            setOpen(true)
            setActive(0)
            onChangeRef.current({ suggestions: merged })
          })
          .catch(e => {
            if (!ctrl.signal.aborted) setErrors(prev => [...prev, `${source.name}: ${e instanceof Error ? e.message : e}`])
          })
          .finally(() => {
            if (!ctrl.signal.aborted) setBusy(n => n - 1)
          })
      })
    }, 250)
  }

  const choose = (s: Suggestion) => {
    onChange({ text: s.label, chosen: { iri: s.iri, label: s.label, sourceId: s.sourceId }, error: undefined })
    setOpen(false)
  }

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setOpen(true)
      setActive(a => Math.min(items.length - 1, a + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive(a => Math.max(0, a - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (open && items[active]) choose(items[active])
      else onSubmit()
    } else if (e.key === 'Escape') setOpen(false)
  }

  const colour = draft.chosen ? colours.get(draft.chosen.sourceId) : undefined
  return (
    <div className={'terminal' + (draft.error ? ' has-error' : '')}>
      <div className="terminal-row">
        <span className="terminal-index">{index + 1}</span>
        <div className="terminal-box">
          <input
            type="text"
            value={draft.text}
            placeholder={index === 0 ? 'Relations between what? Type a name or paste an IRI' : 'and what?'}
            onChange={e => {
              onChange({ text: e.target.value, chosen: undefined, error: undefined })
              search(e.target.value)
            }}
            onFocus={() => items.length && !draft.chosen && setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            onKeyDown={onKey}
            aria-autocomplete="list"
            aria-expanded={open}
          />
          {busy > 0 && <span className="terminal-busy" aria-label="searching" />}
          {open && items.length > 0 && (
            <ul className="suggestions" role="listbox">
              {items.map((s, i) => (
                <li
                  key={s.sourceId + s.iri}
                  role="option"
                  aria-selected={i === active}
                  className={i === active ? 'active' : ''}
                  onMouseDown={e => {
                    e.preventDefault()
                    choose(s)
                  }}
                  onMouseEnter={() => setActive(i)}
                >
                  <span className="dot" style={{ background: colours.get(s.sourceId) ?? 'var(--muted)' }} />
                  <span className="s-label">{s.label}</span>
                  <span className="s-desc">{s.description}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        {onRemove && (
          <button className="secondary icon" onClick={onRemove} title="Remove this input" aria-label="Remove this input">
            ×
          </button>
        )}
      </div>
      {draft.chosen && (
        <div className="terminal-chosen" title={draft.chosen.iri}>
          {colour && <span className="dot" style={{ background: colour }} />}
          {compact(draft.chosen.iri) ?? draft.chosen.iri}
        </div>
      )}
      {repeatOf !== undefined && !draft.error && (
        <div className="terminal-note">Same as input {repeatOf}: its ego network will be shown, everything it links to and the links among those.</div>
      )}
      {draft.error && <div className="terminal-error">{draft.error}</div>}
      {!draft.error && errors.length > 0 && !busy && items.length === 0 && <div className="terminal-error">{errors.join('; ')}</div>}
    </div>
  )
}

/**
 * Settles every input before a search, the way the original did when "Find Relations" was
 * pressed: an IRI is taken as it is; a name that exactly matches one suggestion's label is
 * taken; otherwise the input is flagged for the user to pick from the list.
 */
export function settleDrafts(drafts: Draft[]): { drafts: Draft[]; ok: boolean } {
  let ok = true
  const out = drafts.map(d => {
    if (d.chosen) return d
    const text = d.text.trim()
    if (!text) {
      ok = false
      return { ...d, error: 'Type a name, or paste an IRI.' }
    }
    const direct = directInput(text)
    if (direct) return { ...d, chosen: { iri: direct.iri, label: direct.label, sourceId: '' }, error: undefined }
    const exact = (d.suggestions ?? []).filter(s => s.label.toLowerCase() === text.toLowerCase())
    const unique = new Set(exact.map(s => s.iri))
    if (unique.size === 1) {
      const s = exact[0]
      return { ...d, text: s.label, chosen: { iri: s.iri, label: s.label, sourceId: s.sourceId }, error: undefined }
    }
    ok = false
    return { ...d, error: d.suggestions?.length ? 'More than one match: pick one from the list.' : 'Nothing found yet: pick a suggestion.' }
  })
  return { drafts: out, ok }
}
