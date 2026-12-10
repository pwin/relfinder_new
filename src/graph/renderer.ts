import type { GraphModel } from '@/model/graphModel'
import { NO_CLASS } from '@/model/graphModel'
import type { Layout, LNode } from './layout'

/**
 * Draws the graph onto one canvas.
 *
 * One canvas rather than an element per node is what keeps a few thousand items at full frame
 * rate: no layout, no style recalculation, and strokes batched into a handful of paths. Things
 * outside the viewport are skipped, and text is dropped when it would be too small to read.
 *
 * Colours: the editor's palette (turtle-editor-viewer) for the furniture, and the original
 * RelFinder's for meaning — red #D2001E for the paths through the selection, pale green
 * #CDFFC1 for whatever matches the row picked in a filter table.
 */

export const COLOURS = {
  background: '#ffffff',
  edge: '#bcc3ca',
  arrow: '#8a939c',
  highlight: '#d2001e',
  accent: '#646cff',
  nodeFill: '#f8f9fa',
  nodeBorder: '#adb5bd',
  text: '#213547',
  muted: '#495057',
  focus: '#cdffc1',
  focusBorder: '#5cb85c',
  relFill: '#ffffff',
  relBorder: '#dee2e6',
  valueFill: '#fffbea',
  hidden: '#ced4da',
}

export const FONT = '12px Inter, system-ui, Avenir, Helvetica, Arial, sans-serif'
export const TERMINAL_FONT = '600 13px Inter, system-ui, Avenir, Helvetica, Arial, sans-serif'
export const REL_FONT = '10px Inter, system-ui, Avenir, Helvetica, Arial, sans-serif'

export interface View {
  k: number
  x: number
  y: number
}

export interface DrawState {
  layout: Layout
  model: GraphModel
  view: View
  width: number
  height: number
  dpr: number
  hover: string | null
  showLabels: boolean
  sourceColours: Map<string, string>
  showSources: boolean
  now: number
  fit: (text: string, font: string, max: number) => string
}

const FADE_MS = 450

/** Draws one frame; returns true while something is still fading in. */
export function draw(ctx: CanvasRenderingContext2D, s: DrawState): boolean {
  const { layout, model, view, dpr } = s
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.fillStyle = COLOURS.background
  ctx.fillRect(0, 0, s.width, s.height)
  ctx.setTransform(dpr * view.k, 0, 0, dpr * view.k, dpr * view.x, dpr * view.y)

  // The visible world rectangle, with a margin for boxes that straddle the edge.
  const pad = 120 / view.k
  const x0 = -view.x / view.k - pad
  const y0 = -view.y / view.k - pad
  const x1 = (s.width - view.x) / view.k + pad
  const y1 = (s.height - view.y) / view.k + pad
  const inView = (n: LNode) => n.x! > x0 && n.x! < x1 && n.y! > y0 && n.y! < y1

  const hiRels = new Set<string>()
  const hiNodes = new Set<string>()
  for (const i of model.highlighted) {
    const p = model.paths[i]
    for (const r of p.rels) hiRels.add(r)
    for (const n of p.nodes) hiNodes.add(n)
  }
  const focus = focusMatcher(model)
  let animating = false
  const fade = (shownAt: number) => {
    const t = (s.now - shownAt) / FADE_MS
    if (t < 1) animating = true
    return Math.max(0.08, Math.min(1, t))
  }

  const labelsReadable = s.showLabels && view.k > 0.45
  const textReadable = view.k > 0.32

  // Edges, in two batches: ordinary, then highlighted on top.
  const lw = 1.1 / view.k
  const ordinary = new Path2D()
  const marked = new Path2D()
  const arrows: { x: number; y: number; dx: number; dy: number; hi: boolean }[] = []
  const fading: { path: Path2D; alpha: number; hi: boolean }[] = []
  for (const ln of layout.relNodes) {
    const rel = model.rels.get(ln.ref)
    if (!rel) continue
    const a = layout.nodes.get(rel.s)
    const b = layout.nodes.get(rel.o)
    if (!a || !b || a.x === undefined || b.x === undefined) continue
    if (!inView(a) && !inView(b) && !inView(ln)) continue
    const hi = ln.rels.some(r => hiRels.has(r))
    // A quadratic curve through the label: control point C = 2L − (A + B) / 2.
    const cx = 2 * ln.x! - (a.x + b.x) / 2
    const cy = 2 * ln.y! - (a.y! + b.y!) / 2
    const alpha = fade(rel.shownAt)
    const target = alpha < 1 ? new Path2D() : hi ? marked : ordinary
    target.moveTo(a.x, a.y!)
    target.quadraticCurveTo(cx, cy, b.x, b.y!)
    if (alpha < 1) fading.push({ path: target, alpha, hi })
    const tip = arrowTip(a, b, cx, cy)
    if (tip) arrows.push({ ...tip, hi })
    // Grouped labels can hide a relation running the other way.
    if (ln.rels.length > 1 && ln.rels.some(r => model.rels.get(r)?.s === rel.o)) {
      const back = arrowTip(b, a, cx, cy)
      if (back) arrows.push({ ...back, hi })
    }
  }
  ctx.lineWidth = lw
  ctx.strokeStyle = COLOURS.edge
  ctx.stroke(ordinary)
  for (const f of fading) {
    ctx.globalAlpha = f.alpha
    ctx.strokeStyle = f.hi ? COLOURS.highlight : COLOURS.edge
    ctx.stroke(f.path)
  }
  ctx.globalAlpha = 1
  ctx.lineWidth = 2.4 / view.k
  ctx.strokeStyle = COLOURS.highlight
  ctx.stroke(marked)

  const size = Math.max(5, 7 / Math.sqrt(view.k))
  for (const hi of [false, true]) {
    const p = new Path2D()
    for (const a of arrows) {
      if (a.hi !== hi) continue
      const nx = -a.dy
      const ny = a.dx
      p.moveTo(a.x, a.y)
      p.lineTo(a.x - a.dx * size + nx * size * 0.45, a.y - a.dy * size + ny * size * 0.45)
      p.lineTo(a.x - a.dx * size - nx * size * 0.45, a.y - a.dy * size - ny * size * 0.45)
      p.closePath()
    }
    ctx.fillStyle = hi ? COLOURS.highlight : COLOURS.arrow
    ctx.fill(p)
  }

  // Relation labels.
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = REL_FONT
  for (const ln of layout.relNodes) {
    if (!inView(ln)) continue
    const rel = model.rels.get(ln.ref)
    if (!rel) continue
    const hi = ln.rels.some(r => hiRels.has(r))
    const selected = model.selection?.kind === 'rel' && ln.rels.includes(model.selection.id)
    const focused = focus.rel(ln)
    const hovered = s.hover === ln.id
    ctx.globalAlpha = fade(rel.shownAt)
    if (!labelsReadable && !selected && !hovered) {
      ctx.fillStyle = hi ? COLOURS.highlight : focused ? COLOURS.focusBorder : COLOURS.arrow
      ctx.beginPath()
      ctx.arc(ln.x!, ln.y!, 2.2 / Math.min(1, view.k), 0, Math.PI * 2)
      ctx.fill()
      continue
    }
    roundRect(ctx, ln.x! - ln.w / 2, ln.y! - ln.h / 2, ln.w, ln.h, 4)
    ctx.fillStyle = focused ? COLOURS.focus : COLOURS.relFill
    ctx.fill()
    ctx.lineWidth = (selected || hovered ? 1.6 : 1) / view.k
    ctx.strokeStyle = selected ? COLOURS.text : hi ? COLOURS.highlight : hovered ? COLOURS.accent : focused ? COLOURS.focusBorder : COLOURS.relBorder
    ctx.stroke()
    if (textReadable) {
      ctx.fillStyle = hi ? COLOURS.highlight : COLOURS.muted
      const label = model.predicateLabel(rel.p) + (ln.rels.length > 1 ? ` +${ln.rels.length - 1}` : '')
      ctx.fillText(s.fit(label, REL_FONT, ln.w - 8), ln.x!, ln.y! + 0.5)
    }
  }
  ctx.globalAlpha = 1

  // Resources, inputs last so they sit on top.
  const ordered = layout.entities.slice().sort((a, b) => Number(a.terminal >= 0) - Number(b.terminal >= 0))
  for (const ln of ordered) {
    if (!inView(ln)) continue
    const node = model.nodes.get(ln.ref)
    if (!node) continue
    const terminal = node.terminal >= 0
    const selected = model.selection?.kind === 'node' && model.selection.id === node.id
    const hi = hiNodes.has(node.id) && !terminal
    const focused = !terminal && focus.node(node.id)
    const hovered = s.hover === ln.id
    ctx.globalAlpha = terminal ? 1 : fade(node.shownAt)
    const x = ln.x! - ln.w / 2
    const y = ln.y! - ln.h / 2
    // A value (a date, a number, a name in some language) is not a resource: pale and dashed.
    const value = node.kind === 'lit'
    roundRect(ctx, x, y, ln.w, ln.h, terminal ? 8 : value ? 3 : 6)
    ctx.fillStyle = terminal ? COLOURS.accent : focused ? COLOURS.focus : value ? COLOURS.valueFill : COLOURS.nodeFill
    ctx.fill()
    ctx.setLineDash(value && !selected && !hi ? [3 / view.k, 2 / view.k] : [])
    ctx.lineWidth = (selected || hi ? 2.2 : hovered ? 1.8 : 1) / view.k
    ctx.strokeStyle = selected
      ? COLOURS.text
      : hi
        ? COLOURS.highlight
        : hovered
          ? COLOURS.accent
          : terminal
            ? '#4b52e0'
            : focused
              ? COLOURS.focusBorder
              : COLOURS.nodeBorder
    ctx.stroke()
    ctx.setLineDash([])

    let textLeft = x + 8
    if (s.showSources && !terminal) {
      let i = 0
      for (const src of node.sources) {
        ctx.fillStyle = s.sourceColours.get(src) ?? COLOURS.muted
        ctx.beginPath()
        ctx.arc(x + 7 + i * 6, ln.y!, 2.6, 0, Math.PI * 2)
        ctx.fill()
        i += 1
      }
      textLeft = x + 6 + i * 6 + 3
    }
    if (ln.pinned && !terminal) {
      ctx.fillStyle = COLOURS.muted
      ctx.beginPath()
      ctx.arc(x + ln.w - 4, y + 4, 2, 0, Math.PI * 2)
      ctx.fill()
    }
    if (textReadable || terminal) {
      const font = terminal ? TERMINAL_FONT : FONT
      ctx.font = font
      ctx.fillStyle = terminal ? '#ffffff' : node.labelFromData ? COLOURS.text : COLOURS.muted
      const room = x + ln.w - 7 - textLeft
      ctx.textAlign = 'left'
      const text = s.fit(node.label, font, room)
      ctx.fillText(text, textLeft + Math.max(0, (room - measureCached(ctx, text, font)) / 2), ln.y! + 0.5)
    }
  }
  ctx.globalAlpha = 1
  ctx.textAlign = 'center'
  return animating
}

const widths = new Map<string, number>()
function measureCached(ctx: CanvasRenderingContext2D, text: string, font: string): number {
  const key = font + '\u0000' + text
  let w = widths.get(key)
  if (w === undefined) {
    ctx.font = font
    w = ctx.measureText(text).width
    if (widths.size > 20000) widths.clear()
    widths.set(key, w)
  }
  return w
}

/**
 * Where the curve from a to b leaves b's box, and its direction there. Walks back along the
 * curve from b until the point is outside the box: a few steps per edge, and it puts the
 * arrowhead on the border however wide the label.
 */
function arrowTip(a: LNode, b: LNode, cx: number, cy: number): { x: number; y: number; dx: number; dy: number } | undefined {
  const hw = b.w / 2 + 2
  const hh = b.h / 2 + 2
  let t = 1
  let x = b.x!
  let y = b.y!
  for (let i = 0; i < 40 && Math.abs(x - b.x!) < hw && Math.abs(y - b.y!) < hh; i += 1) {
    t -= 0.025
    const u = 1 - t
    x = u * u * a.x! + 2 * u * t * cx + t * t * b.x!
    y = u * u * a.y! + 2 * u * t * cy + t * t * b.y!
  }
  if (t <= 0.05) return undefined
  const u = 1 - t
  let dx = 2 * u * (cx - a.x!) + 2 * t * (b.x! - cx)
  let dy = 2 * u * (cy - a.y!) + 2 * t * (b.y! - cy)
  const len = Math.hypot(dx, dy) || 1
  dx /= len
  dy /= len
  return { x, y, dx, dy }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
}

/** Which nodes and labels match the filter row picked by the user. */
function focusMatcher(model: GraphModel): { node: (id: string) => boolean; rel: (ln: LNode) => boolean } {
  const f = model.focus
  const none = { node: () => false, rel: () => false }
  if (!f) return none
  switch (f.kind) {
    case 'link':
      return { node: () => false, rel: ln => ln.rels.some(r => model.rels.get(r)?.p === f.id) }
    case 'class':
      return {
        node: id => {
          const n = model.nodes.get(id)
          return !!n && (f.id === NO_CLASS ? n.classes.length === 0 : n.classes.includes(f.id))
        },
        rel: () => false,
      }
    case 'connectivity':
      return { node: id => String(model.nodes.get(id)?.reaches.size) === f.id, rel: () => false }
    case 'length': {
      const nodes = new Set<string>()
      const rels = new Set<string>()
      for (const p of model.paths) {
        if (p.visible && p.lengthKey === f.id) {
          p.nodes.forEach(n => nodes.add(n))
          p.rels.forEach(r => rels.add(r))
        }
      }
      return { node: id => nodes.has(id), rel: ln => ln.rels.some(r => rels.has(r)) }
    }
    case 'source':
      return {
        node: id => !!model.nodes.get(id)?.sources.has(f.id),
        rel: ln => ln.rels.some(r => model.rels.get(r)?.sources.has(f.id)),
      }
  }
}
