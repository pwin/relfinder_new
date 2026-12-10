import { useEffect, useRef, useState } from 'react'
import { compact } from '@/rdf/terms'
import type { SearchEngine } from '@/search/engine'
import { download } from '@/util/download'
import { Layout, type LNode } from './layout'
import { draw, FONT, REL_FONT, TERMINAL_FONT, type View } from './renderer'
import './GraphCanvas.css'

interface Props {
  engine: SearchEngine
  sourceColours: Map<string, string>
  showSources: boolean
  /** Double-click on a resource: add its ego network to the graph. */
  onExpand: (nodeId: string) => void
}

const measureCtx = document.createElement('canvas').getContext('2d')!
const widthCache = new Map<string, number>()
function textWidth(text: string, font: string): number {
  const key = font + '\u0000' + text
  let w = widthCache.get(key)
  if (w === undefined) {
    measureCtx.font = font
    w = measureCtx.measureText(text).width
    if (widthCache.size > 50000) widthCache.clear()
    widthCache.set(key, w)
  }
  return w
}

const fitCache = new Map<string, string>()
/** The text, cut with an ellipsis to fit `max` pixels. Cached, because labels rarely change. */
function fitText(text: string, font: string, max: number): string {
  const key = `${font}\u0000${Math.round(max)}\u0000${text}`
  let out = fitCache.get(key)
  if (out !== undefined) return out
  if (textWidth(text, font) <= max) out = text
  else {
    let lo = 0
    let hi = text.length
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (textWidth(text.slice(0, mid) + '…', font) <= max) lo = mid
      else hi = mid - 1
    }
    out = text.slice(0, lo) + '…'
  }
  if (fitCache.size > 50000) fitCache.clear()
  fitCache.set(key, out)
  return out
}

export default function GraphCanvas({ engine, sourceColours, showSources, onExpand }: Props) {
  const model = engine.model
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const tipRef = useRef<HTMLDivElement>(null)
  const [showLabels, setShowLabels] = useState(true)
  const [group, setGroup] = useState(false)
  const [, rerender] = useState(0)

  // Everything the frame loop reads lives in one ref, so pointer events and the loop never
  // wait on React.
  const live = useRef({
    layout: null as unknown as Layout,
    view: { k: 1, x: 400, y: 300 } as View,
    width: 800,
    height: 600,
    dpr: 1,
    hover: null as string | null,
    showLabels: true,
    sourceColours,
    showSources,
    raf: 0,
    drag: null as null | { node?: LNode; startX: number; startY: number; lastX: number; lastY: number; moved: boolean },
    userMoved: false,
    structure: -1,
    invalidate: () => {},
    fit: () => {},
    onExpand,
  })
  const L = live.current
  L.sourceColours = sourceColours
  L.showSources = showSources
  L.showLabels = showLabels
  L.onExpand = onExpand

  if (!L.layout) {
    L.layout = new Layout(model, {
      entity: (label, terminal) =>
        Math.min(terminal ? 240 : 170, Math.max(terminal ? 70 : 44, textWidth(label, terminal ? TERMINAL_FONT : FONT) + (terminal ? 24 : 26))),
      rel: label => Math.min(130, Math.max(22, textWidth(label, REL_FONT) + 10)),
    })
  }

  useEffect(() => {
    const canvas = canvasRef.current!
    const ctx = canvas.getContext('2d', { alpha: false })!
    const layout = L.layout

    const fit = () => {
      const b = layout.bounds()
      if (!b) return
      const margin = 40
      const k = Math.min(2, Math.max(0.08, Math.min((L.width - margin * 2) / (b.x1 - b.x0 || 1), (L.height - margin * 2) / (b.y1 - b.y0 || 1))))
      L.view = { k, x: L.width / 2 - ((b.x0 + b.x1) / 2) * k, y: L.height / 2 - ((b.y0 + b.y1) / 2) * k }
    }

    let wasActive = false
    const timing = { tick: 0, draw: 0, frames: 0 }
    if (new URLSearchParams(location.search).has('debug')) Object.assign(window, { relfinderTiming: timing, relfinderCanvas: L })
    const frame = () => {
      L.raf = 0
      const dragging = !!L.drag?.node
      const t0 = performance.now()
      if (layout.active) layout.tick()
      const t1 = performance.now()
      const animating = draw(ctx, {
        layout,
        model,
        view: L.view,
        width: L.width,
        height: L.height,
        dpr: L.dpr,
        hover: L.hover,
        showLabels: L.showLabels,
        sourceColours: L.sourceColours,
        showSources: L.showSources,
        now: performance.now(),
        fit: fitText,
      })
      timing.tick += t1 - t0
      timing.draw += performance.now() - t1
      timing.frames += 1
      const active = layout.active
      // Once a search's layout has settled, frame it — unless the user has already moved the view.
      if (wasActive && !active && !L.userMoved) {
        fit()
        L.invalidate()
      }
      wasActive = active
      if (active || animating || dragging) L.raf = requestAnimationFrame(frame)
    }
    L.invalidate = () => {
      if (!L.raf) L.raf = requestAnimationFrame(frame)
    }

    const resize = () => {
      const rect = wrapRef.current!.getBoundingClientRect()
      const first = L.width === 800 && L.height === 600 && L.view.x === 400
      const dx = rect.width / 2 - L.width / 2
      const dy = rect.height / 2 - L.height / 2
      L.width = Math.max(1, rect.width)
      L.height = Math.max(1, rect.height)
      L.dpr = window.devicePixelRatio || 1
      canvas.width = Math.round(L.width * L.dpr)
      canvas.height = Math.round(L.height * L.dpr)
      canvas.style.width = L.width + 'px'
      canvas.style.height = L.height + 'px'
      if (first) L.view = { k: 1, x: L.width / 2, y: L.height / 2 }
      else L.view = { ...L.view, x: L.view.x + dx, y: L.view.y + dy }
      layout.setSize(L.width / L.view.k, L.height / L.view.k)
      L.invalidate()
    }
    const ro = new ResizeObserver(resize)
    ro.observe(wrapRef.current!)
    resize()

    const onModel = () => {
      if (model.structure !== L.structure) {
        if (model.paths.length === 0) L.userMoved = false
        L.structure = model.structure
        layout.sync()
      } else {
        layout.remeasure()
      }
      L.invalidate()
    }
    const unsubscribe = model.subscribe(onModel)
    onModel()

    // --- Pointer handling ------------------------------------------------------------------
    const world = (e: { clientX: number; clientY: number }) => {
      const r = canvas.getBoundingClientRect()
      return { sx: e.clientX - r.left, sy: e.clientY - r.top, x: (e.clientX - r.left - L.view.x) / L.view.k, y: (e.clientY - r.top - L.view.y) / L.view.k }
    }
    const labelsShown = () => L.showLabels && L.view.k > 0.45

    const showTip = (node: LNode | undefined, sx: number, sy: number) => {
      const tip = tipRef.current!
      if (!node) {
        tip.style.display = 'none'
        return
      }
      let title = ''
      let sub = ''
      if (node.kind === 'entity') {
        const n = model.nodes.get(node.ref)
        title = n?.label ?? node.ref
        sub = n?.kind === 'iri' ? (compact(node.ref) ?? node.ref) : (n?.kind ?? '')
      } else {
        const rels = node.rels.map(r => model.rels.get(r)).filter(Boolean)
        title = rels.map(r => model.predicateLabel(r!.p)).join(', ')
        sub = rels.map(r => compact(r!.p) ?? r!.p).join(', ')
      }
      tip.textContent = ''
      const t = document.createElement('strong')
      t.textContent = title
      const s = document.createElement('span')
      s.textContent = sub
      tip.append(t, s)
      tip.style.display = 'block'
      tip.style.left = Math.min(sx + 14, L.width - 260) + 'px'
      tip.style.top = sy + 16 + 'px'
    }

    const onDown = (e: PointerEvent) => {
      canvas.focus()
      canvas.setPointerCapture(e.pointerId)
      const p = world(e)
      const node = layout.hit(p.x, p.y, L.view.k, labelsShown())
      L.drag = { node: node?.kind === 'entity' ? node : undefined, startX: p.sx, startY: p.sy, lastX: p.sx, lastY: p.sy, moved: false }
      if (L.drag.node) layout.reheat(0.15)
    }
    const onMove = (e: PointerEvent) => {
      const p = world(e)
      const d = L.drag
      if (d) {
        if (!d.moved && Math.hypot(p.sx - d.startX, p.sy - d.startY) > 3) d.moved = true
        if (d.moved) {
          if (d.node) {
            layout.pin(d.node, p.x, p.y)
            layout.reheat(0.12)
          } else {
            L.view = { ...L.view, x: L.view.x + p.sx - d.lastX, y: L.view.y + p.sy - d.lastY }
            L.userMoved = true
          }
          L.invalidate()
        }
        d.lastX = p.sx
        d.lastY = p.sy
        showTip(undefined, 0, 0)
        return
      }
      const node = layout.hit(p.x, p.y, L.view.k, labelsShown())
      const id = node?.id ?? null
      if (id !== L.hover) {
        L.hover = id
        canvas.style.cursor = node ? 'pointer' : 'grab'
        L.invalidate()
      }
      showTip(node, p.sx, p.sy)
    }
    const onUp = (e: PointerEvent) => {
      const d = L.drag
      L.drag = null
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId)
      if (!d || d.moved) return
      const p = world(e)
      const node = layout.hit(p.x, p.y, L.view.k, labelsShown())
      if (!node) model.select(null)
      else if (node.kind === 'entity') {
        const same = model.selection?.kind === 'node' && model.selection.id === node.ref
        model.select(same ? null : { kind: 'node', id: node.ref })
      } else model.select({ kind: 'rel', id: node.ref })
      L.invalidate()
    }
    // Double-click grows the graph around a resource: everything it links to, and the links
    // among those. (Releasing a pinned node is P, or Re-layout.)
    const onDouble = (e: MouseEvent) => {
      const p = world(e)
      const node = layout.hit(p.x, p.y, L.view.k, labelsShown())
      if (node?.kind !== 'entity' || model.nodes.get(node.ref)?.kind !== 'iri') return
      // The two clicks before a double-click toggle the selection; leave it on the node.
      model.select({ kind: 'node', id: node.ref })
      L.onExpand(node.ref)
      L.invalidate()
    }
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const p = world(e)
      const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015))
      const k = Math.min(4, Math.max(0.06, L.view.k * factor))
      L.view = { k, x: p.sx - p.x * k, y: p.sy - p.y * k }
      L.userMoved = true
      showTip(undefined, 0, 0)
      L.invalidate()
    }
    const onLeave = () => {
      if (L.hover) {
        L.hover = null
        L.invalidate()
      }
      showTip(undefined, 0, 0)
    }
    const onKey = (e: KeyboardEvent) => {
      const sel = model.selection
      if (e.key === 'f') {
        fit()
        L.userMoved = false
      } else if (e.key === 'Escape') model.select(null)
      else if ((e.key === 'Delete' || e.key === 'h') && sel?.kind === 'node') model.setNodeHidden(sel.id, true)
      else if (e.key === 'p' && sel?.kind === 'node') {
        const ln = layout.nodes.get(sel.id)
        if (ln?.pinned) layout.unpin(ln)
        else if (ln) layout.pin(ln, ln.x!, ln.y!)
      } else return
      L.invalidate()
    }

    canvas.addEventListener('pointerdown', onDown)
    canvas.addEventListener('pointermove', onMove)
    canvas.addEventListener('pointerup', onUp)
    canvas.addEventListener('pointercancel', onUp)
    canvas.addEventListener('dblclick', onDouble)
    canvas.addEventListener('wheel', onWheel, { passive: false })
    canvas.addEventListener('pointerleave', onLeave)
    canvas.addEventListener('keydown', onKey)
    L.fit = () => {
      fit()
      L.userMoved = false
      L.invalidate()
    }
    return () => {
      unsubscribe()
      ro.disconnect()
      cancelAnimationFrame(L.raf)
      L.raf = 0
      canvas.removeEventListener('pointerdown', onDown)
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerup', onUp)
      canvas.removeEventListener('pointercancel', onUp)
      canvas.removeEventListener('dblclick', onDouble)
      canvas.removeEventListener('wheel', onWheel)
      canvas.removeEventListener('pointerleave', onLeave)
      canvas.removeEventListener('keydown', onKey)
    }
  }, [model, L])

  useEffect(() => L.invalidate(), [showLabels, sourceColours, showSources, L])

  const toggleGroup = () => {
    L.layout.group = !group
    setGroup(!group)
    L.layout.sync()
    L.invalidate()
    rerender(n => n + 1)
  }

  const exportPng = () => canvasRef.current?.toBlob(blob => blob && download('relfinder-graph.png', blob))
  const exportTriples = () =>
    download('relfinder-graph.nt', new Blob([model.visibleTriples().join('\n') + '\n'], { type: 'application/n-triples' }))

  return (
    <div className="graph-wrap" ref={wrapRef}>
      <canvas ref={canvasRef} className="graph-canvas" tabIndex={0} aria-label="Relationship graph" />
      <div className="graph-tip" ref={tipRef} />
      <div className="graph-tools">
        <button onClick={() => L.fit()} title="Fit the graph to the window (F)">
          Fit
        </button>
        <button
          onClick={() => {
            L.layout.relax()
            L.invalidate()
          }}
          title="Release every pinned node and lay the graph out again"
        >
          Re-layout
        </button>
        <label title="Show the link labels">
          <input type="checkbox" checked={showLabels} onChange={e => setShowLabels(e.target.checked)} /> Labels
        </label>
        <label title="One label per pair of resources, as the original aggregated parallel links">
          <input type="checkbox" checked={group} onChange={toggleGroup} /> Group parallel links
        </label>
        <span className="graph-tools-sep" />
        <button onClick={exportPng} title="Save the picture as PNG">
          PNG
        </button>
        <button onClick={exportTriples} title="Save the visible triples as N-Triples">
          Triples
        </button>
      </div>
    </div>
  )
}
