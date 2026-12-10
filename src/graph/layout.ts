import {
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force'
import type { GraphModel } from '@/model/graphModel'
import { forceBoxCollide } from './boxCollide'

/**
 * Where everything sits, and the physics that moves it.
 *
 * The original's layout: every relation is two springs, subject → label → object, so the
 * label is a body in the simulation and labels push each other apart as nodes do; the inputs
 * are pinned round an ellipse. The physics is d3-force rather than SpringGraph's: Barnes–Hut
 * repulsion is O(n log n) where SpringGraph compared every pair of nodes, and the simulation
 * stops when it has cooled, so a settled graph costs nothing until something changes.
 *
 * The simulation is ticked by the canvas's own animation loop (`tick`), never by d3's timer,
 * so there is exactly one place per frame that moves and draws.
 */

export interface LNode extends SimulationNodeDatum {
  id: string
  kind: 'entity' | 'rel'
  /** The model node for an entity; the model relations for a label (several when grouped). */
  ref: string
  rels: string[]
  /** Box size in world units. */
  w: number
  h: number
  terminal: number
  /** Placed by hand; stays where it was put. */
  pinned: boolean
}

type LLink = SimulationLinkDatum<LNode> & { source: LNode; target: LNode }

export interface Measure {
  entity(label: string, terminal: boolean): number
  rel(label: string): number
}

export const ENTITY_H = 24
export const TERMINAL_H = 30
export const REL_H = 16

export class Layout {
  readonly nodes = new Map<string, LNode>()
  entities: LNode[] = []
  relNodes: LNode[] = []
  /** Group relations between the same two nodes behind one label, as the original's aggregation did. */
  group = false
  private sim: Simulation<LNode, LLink>
  private width = 800
  private height = 600

  constructor(
    private model: GraphModel,
    private measure: Measure,
  ) {
    this.sim = forceSimulation<LNode, LLink>([])
      .stop()
      .alphaDecay(0.028)
      .velocityDecay(0.42)
      .force('charge', forceManyBody<LNode>().strength(n => (n.kind === 'entity' ? -340 : -110)).distanceMax(900).theta(0.9))
      .force(
        'link',
        forceLink<LNode, LLink>([])
          .id(n => n.id)
          .distance(l => 18 + (l.source.w + l.target.w) / 3.2)
          .strength(0.7),
      )
      .force('collide', forceBoxCollide(8, 0.7))
      .force('x', forceX<LNode>(0).strength(0.012))
      .force('y', forceY<LNode>(0).strength(0.03))
  }

  get alpha(): number {
    return this.sim.alpha()
  }

  get active(): boolean {
    return this.sim.alpha() > this.sim.alphaMin()
  }

  /** One step of the physics. */
  tick(): void {
    if (this.active) this.sim.tick()
  }

  reheat(alpha = 0.6): void {
    this.sim.alpha(Math.max(this.sim.alpha(), alpha))
  }

  setSize(width: number, height: number): void {
    if (width === this.width && height === this.height) return
    this.width = width
    this.height = height
    this.placeTerminals(false)
    this.reheat(0.2)
  }

  /** Brings the layout in line with what the model shows. Called when visibility changes. */
  sync(): void {
    const model = this.model
    const keep = new Set<string>()
    const entities: LNode[] = []
    const relNodes: LNode[] = []
    const links: LLink[] = []
    let added = 0

    for (const node of model.nodes.values()) {
      if (!node.visible) continue
      keep.add(node.id)
      let ln = this.nodes.get(node.id)
      const w = this.measure.entity(node.label, node.terminal >= 0)
      if (!ln) {
        ln = { id: node.id, kind: 'entity', ref: node.id, rels: [], w, h: node.terminal >= 0 ? TERMINAL_H : ENTITY_H, terminal: node.terminal, pinned: false }
        this.nodes.set(node.id, ln)
        added += 1
      } else {
        ln.w = w
        ln.terminal = node.terminal
      }
      entities.push(ln)
    }
    this.entities = entities
    this.placeTerminals(true)

    // Labels: one per relation, or one per pair of nodes when grouped.
    const groups = new Map<string, string[]>()
    for (const rel of model.rels.values()) {
      if (!rel.visible) continue
      const key = this.group ? 'g:' + [rel.s, rel.o].sort().join('\u0000') : 'r:' + rel.id
      const list = groups.get(key)
      if (list) list.push(rel.id)
      else groups.set(key, [rel.id])
    }
    for (const [key, rels] of groups) {
      keep.add(key)
      const first = model.rels.get(rels[0])!
      const label = model.predicateLabel(first.p) + (rels.length > 1 ? ` +${rels.length - 1}` : '')
      const w = this.measure.rel(label)
      let ln = this.nodes.get(key)
      if (!ln) {
        ln = { id: key, kind: 'rel', ref: rels[0], rels, w, h: REL_H, terminal: -1, pinned: false }
        this.nodes.set(key, ln)
        added += 1
      } else {
        ln.rels = rels
        ln.ref = rels[0]
        ln.w = w
      }
      relNodes.push(ln)
      const s = this.nodes.get(first.s)!
      const o = this.nodes.get(first.o)!
      links.push({ source: s, target: ln }, { source: ln, target: o })
    }

    for (const id of [...this.nodes.keys()]) if (!keep.has(id)) this.nodes.delete(id)

    // New things start next to what they connect to, so the graph grows from where it is
    // rather than exploding from the centre.
    for (const ln of entities) if (ln.x === undefined) this.seed(ln, links)
    for (const ln of relNodes) {
      if (ln.x !== undefined) continue
      const rel = model.rels.get(ln.ref)!
      const s = this.nodes.get(rel.s)!
      const o = this.nodes.get(rel.o)!
      ln.x = ((s.x ?? 0) + (o.x ?? 0)) / 2 + (Math.random() - 0.5) * 10
      ln.y = ((s.y ?? 0) + (o.y ?? 0)) / 2 + (Math.random() - 0.5) * 10
    }

    this.relNodes = relNodes
    this.sim.nodes([...entities, ...relNodes])
    ;(this.sim.force('link') as ReturnType<typeof forceLink<LNode, LLink>>).links(links)
    this.reheat(added ? 0.5 : 0.25)
  }

  /**
   * Re-measures boxes after labels arrive, without restarting the physics unless a box grew
   * or shrank enough to matter for collisions.
   */
  remeasure(): void {
    let changed = false
    for (const ln of this.entities) {
      const node = this.model.nodes.get(ln.ref)
      if (!node) continue
      const w = this.measure.entity(node.label, node.terminal >= 0)
      if (Math.abs(w - ln.w) > 12) changed = true
      ln.w = w
    }
    for (const ln of this.relNodes) {
      const rel = this.model.rels.get(ln.ref)
      if (!rel) continue
      const w = this.measure.rel(this.model.predicateLabel(rel.p) + (ln.rels.length > 1 ? ` +${ln.rels.length - 1}` : ''))
      if (Math.abs(w - ln.w) > 12) changed = true
      ln.w = w
    }
    if (changed) this.reheat(0.12)
  }

  /** The world rectangle the resources occupy. */
  bounds(): { x0: number; y0: number; x1: number; y1: number } | undefined {
    if (!this.entities.length) return undefined
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (const n of [...this.entities, ...this.relNodes]) {
      if (n.x === undefined) continue
      x0 = Math.min(x0, n.x - n.w / 2)
      x1 = Math.max(x1, n.x + n.w / 2)
      y0 = Math.min(y0, n.y! - n.h / 2)
      y1 = Math.max(y1, n.y! + n.h / 2)
    }
    return { x0, y0, x1, y1 }
  }

  /** The topmost thing under a world point: resources first, then labels. */
  hit(x: number, y: number, k: number, labels: boolean): LNode | undefined {
    for (let i = this.entities.length - 1; i >= 0; i -= 1) {
      const n = this.entities[i]
      if (n.terminal >= 0 && Math.abs(x - n.x!) <= n.w / 2 && Math.abs(y - n.y!) <= n.h / 2) return n
    }
    for (let i = this.entities.length - 1; i >= 0; i -= 1) {
      const n = this.entities[i]
      if (Math.abs(x - n.x!) <= n.w / 2 && Math.abs(y - n.y!) <= n.h / 2) return n
    }
    const slack = labels ? 0 : 5 / k
    for (let i = this.relNodes.length - 1; i >= 0; i -= 1) {
      const n = this.relNodes[i]
      const hw = labels ? n.w / 2 : slack
      const hh = labels ? n.h / 2 : slack
      if (Math.abs(x - n.x!) <= hw && Math.abs(y - n.y!) <= hh) return n
    }
    return undefined
  }

  /** Lets go of every node placed by hand and lays the graph out again. */
  relax(): void {
    for (const ln of this.nodes.values()) {
      if (ln.terminal >= 0) {
        ln.pinned = false
        continue
      }
      ln.pinned = false
      ln.fx = ln.fy = null
    }
    this.placeTerminals(false)
    this.reheat(1)
  }

  pin(ln: LNode, x: number, y: number): void {
    ln.fx = ln.x = x
    ln.fy = ln.y = y
    ln.pinned = true
  }

  unpin(ln: LNode): void {
    ln.pinned = false
    if (ln.terminal >= 0) this.placeTerminals(false)
    else ln.fx = ln.fy = null
    this.reheat(0.3)
  }

  /** The original's ellipse: inputs evenly round it, starting at the left. */
  private placeTerminals(onlyUnplaced: boolean): void {
    const terms = this.entities.filter(n => n.terminal >= 0).sort((a, b) => a.terminal - b.terminal)
    const n = terms.length
    if (!n) return
    const a = Math.max(220, this.width / 2 - 150)
    const b = Math.max(140, this.height / 2 - 80)
    terms.forEach((t, i) => {
      if (t.pinned || (onlyUnplaced && t.fx != null)) return
      // One input on its own (an ego network) sits in the middle of what surrounds it.
      if (n === 1) {
        t.fx = t.x = 0
        t.fy = t.y = 0
        return
      }
      const angle = ((i * 360) / n - 180) * (Math.PI / 180)
      t.fx = t.x = a * Math.cos(angle)
      t.fy = t.y = n === 2 ? 0 : b * Math.sin(angle)
    })
  }

  private seed(ln: LNode, links: LLink[]): void {
    let x = 0
    let y = 0
    let count = 0
    for (const l of links) {
      const other = l.source === ln ? l.target : l.target === ln ? l.source : undefined
      if (!other) continue
      // Through the label node to the entity beyond it.
      for (const l2 of links) {
        const far = l2.source === other ? l2.target : l2.target === other ? l2.source : undefined
        if (far && far !== ln && far.x !== undefined) {
          x += far.x
          y += far.y!
          count += 1
        }
      }
    }
    const jitter = () => (Math.random() - 0.5) * 60
    ln.x = (count ? x / count : 0) + jitter()
    ln.y = (count ? y / count : 0) + jitter()
  }
}
