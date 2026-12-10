import { localName, type Term } from '@/rdf/terms'
import type { FoundPath } from '@/search/parsePaths'

/**
 * Everything found so far, and what is currently shown.
 *
 * Lives outside React: a search adds paths from many concurrent queries and the canvas reads
 * positions sixty times a second, so neither should go through component state. React reads
 * it through `subscribe`/`version` (useSyncExternalStore), and changes are coalesced into one
 * notification per animation frame.
 *
 * The rules follow the original RelFinder (see ORIGINAL-RELFINDER.md, §9): four facets —
 * length, class, link type, connectivity — each with visible/total counts; a path is shown
 * only if its length, every link type on it and every class along it are shown, and the
 * *highest* connectivity level among its found nodes is shown. Two facets are new: the source
 * a path came from, and nodes the user has hidden one by one.
 */

export interface GNode {
  id: string
  kind: Term['t']
  label: string
  /** True once a label has come from the data rather than from the IRI. */
  labelFromData: boolean
  /** Index among the inputs, or -1 for a found node. */
  terminal: number
  types: string[]
  /** The most specific of `types`; what the class facet groups by. */
  classes: string[]
  sources: Set<string>
  paths: number[]
  /** Inputs this node's paths connect it to; its size is the connectivity level. */
  reaches: Set<string>
  aliases: Set<string>
  hidden: boolean
  visible: boolean
  /** When it last became visible, for the fade-in. */
  shownAt: number
}

export interface GRel {
  id: string
  s: string
  p: string
  o: string
  paths: number[]
  sources: Set<string>
  visible: boolean
  shownAt: number
}

export interface GPath {
  idx: number
  /** `ego` paths make up the ego network of an input given twice; see `foundIndices`. */
  kind: 'path' | 'ego'
  key: string
  a: string
  b: string
  nodes: string[]
  rels: string[]
  length: number
  /** Its row in the Length filter: the number of links, or `ego` for every ego path. */
  lengthKey: string
  sources: Set<string>
  visible: boolean
}

/** The ego network's row in the Length filter. */
export const EGO_LENGTH = 'ego'

/**
 * Where the found nodes sit on a path: between the two inputs, or, on an ego path, everything
 * after the input it surrounds. These are the nodes the class, connectivity and hidden-node
 * rules look at.
 */
function foundIndices(path: { kind: 'path' | 'ego'; nodes: string[] }): [number, number] {
  return path.kind === 'ego' ? [1, path.nodes.length] : [1, path.nodes.length - 1]
}

export type FacetKind = 'length' | 'class' | 'link' | 'connectivity' | 'source'

export interface Facet {
  id: string
  label: string
  visible: boolean
  total: number
  shown: number
}

export type Selection = { kind: 'node'; id: string } | { kind: 'rel'; id: string } | null

export const NO_CLASS = ''

export class GraphModel {
  nodes = new Map<string, GNode>()
  rels = new Map<string, GRel>()
  paths: GPath[] = []
  private pathByKey = new Map<string, number>()
  terminals: string[] = []
  /** Source IRI → the input IRI it stands for (via owl:sameAs). */
  aliases = new Map<string, string>()
  predicateLabels = new Map<string, string>()
  classLabels = new Map<string, string>()
  facets: Record<FacetKind, Map<string, Facet>> = {
    length: new Map(),
    class: new Map(),
    link: new Map(),
    connectivity: new Map(),
    source: new Map(),
  }
  sourceLabels = new Map<string, string>()

  /**
   * The original's "graph is full" rule: past this many paths, link types and lengths seen for
   * the first time start hidden, and the user opts in. 0 turns it off.
   */
  autoHideAfter = 150
  /** Facets the rule hid, as `kind:id`, so "show them" leaves the user's own choices alone. */
  private autoHiddenIds = new Set<string>()

  get autoHidden(): number {
    let n = 0
    for (const key of this.autoHiddenIds) {
      const [kind, ...rest] = key.split(':')
      if (this.facets[kind as FacetKind].get(rest.join(':'))?.visible === false) n += 1
    }
    return n
  }

  revealAutoHidden(): void {
    for (const key of this.autoHiddenIds) {
      const [kind, ...rest] = key.split(':')
      const f = this.facets[kind as FacetKind].get(rest.join(':'))
      if (f) f.visible = true
    }
    this.autoHiddenIds.clear()
    this.dirty = true
    this.commit(true)
  }

  selection: Selection = null
  /** A facet row picked in a filter table; matching things are tinted. */
  focus: { kind: FacetKind; id: string } | null = null
  /** Visible paths through the selection, drawn in red. */
  highlighted = new Set<number>()

  /** Bumped on every change. */
  version = 0
  /** Bumped only when what is visible changes, which is all the layout needs to know. */
  structure = 0

  private listeners = new Set<() => void>()
  private pending = false
  private dirty = false

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  getVersion = (): number => this.version

  clear(): void {
    this.nodes.clear()
    this.rels.clear()
    this.paths = []
    this.pathByKey.clear()
    this.terminals = []
    this.aliases.clear()
    for (const f of Object.values(this.facets)) f.clear()
    this.autoHiddenIds.clear()
    this.selection = null
    this.focus = null
    this.highlighted.clear()
    this.dirty = true
    this.commit()
  }

  /** Adds the inputs as pinned nodes. Earlier inputs stay when searches accumulate. */
  setTerminals(inputs: { iri: string; label: string }[]): void {
    for (const input of inputs) {
      if (!this.terminals.includes(input.iri)) this.terminals.push(input.iri)
      const node = this.ensureNode(input.iri, { t: 'iri', v: input.iri })
      node.terminal = this.terminals.indexOf(input.iri)
      // No label, or only the name guessed from the IRI: leave it for the data to supply.
      if (input.label && input.label !== localName(input.iri) && !node.labelFromData) {
        node.label = input.label
        node.labelFromData = true
      }
    }
    this.dirty = true
    this.commit()
  }

  addAlias(sourceIri: string, inputIri: string): void {
    if (sourceIri === inputIri) return
    this.aliases.set(sourceIri, inputIri)
    this.nodes.get(inputIri)?.aliases.add(sourceIri)
  }

  alias = (id: string): string => this.aliases.get(id) ?? id

  /** Returns how many of the paths were new. */
  addPaths(found: FoundPath[], sourceId: string): number {
    let added = 0
    const isFull = () => this.autoHideAfter > 0 && this.paths.length >= this.autoHideAfter
    this.ensureFacet('source', sourceId, this.sourceLabels.get(sourceId) ?? sourceId, true)
    for (const fp of found) {
      const existing = this.pathByKey.get(fp.key)
      if (existing !== undefined) {
        const path = this.paths[existing]
        if (!path.sources.has(sourceId)) {
          path.sources.add(sourceId)
          for (const r of path.rels) this.rels.get(r)!.sources.add(sourceId)
          for (const n of path.nodes) this.nodes.get(n)!.sources.add(sourceId)
          this.dirty = true
        }
        continue
      }
      const idx = this.paths.length
      const length = fp.steps.length
      const kind = fp.kind ?? 'path'
      const lengthKey = kind === 'ego' ? EGO_LENGTH : String(length)
      if (!this.facets.length.has(lengthKey)) {
        if (!this.ensureFacet('length', lengthKey, lengthKey, !isFull()).visible) this.autoHiddenIds.add('length:' + lengthKey)
      }
      const path: GPath = {
        idx,
        kind,
        key: fp.key,
        a: fp.a,
        b: fp.b,
        nodes: fp.nodes,
        rels: [],
        length,
        lengthKey,
        sources: new Set([sourceId]),
        visible: false,
      }
      const last = fp.nodes.length - 1
      fp.nodes.forEach((id, i) => {
        const found = i > 0 && (kind === 'ego' || i < last)
        const term: Term = found ? fp.terms[i - 1] : { t: 'iri', v: id }
        const node = this.ensureNode(id, term)
        node.sources.add(sourceId)
        node.paths.push(idx)
        if (node.terminal < 0) {
          // Connectivity counts inputs. A path reaches both of its inputs; an ego path reaches
          // the one it surrounds, or none when it surrounds a node expanded by double-clicking.
          if (this.terminals.includes(fp.a)) node.reaches.add(fp.a)
          if (kind === 'path') node.reaches.add(fp.b)
        }
      })
      for (const step of fp.steps) {
        const id = `${step.s} ${step.p} ${step.o}`
        let rel = this.rels.get(id)
        if (!rel) {
          rel = { id, s: step.s, p: step.p, o: step.o, paths: [], sources: new Set(), visible: false, shownAt: 0 }
          this.rels.set(id, rel)
          if (!this.facets.link.has(step.p)) {
            const facet = this.ensureFacet('link', step.p, this.predicateLabel(step.p), !isFull())
            if (!facet.visible) this.autoHiddenIds.add('link:' + step.p)
          }
        }
        rel.paths.push(idx)
        rel.sources.add(sourceId)
        path.rels.push(id)
      }
      this.paths.push(path)
      this.pathByKey.set(fp.key, idx)
      added += 1
      this.dirty = true
    }
    if (added) this.commit()
    return added
  }

  /** Labels from the data. Only replaces a label that was guessed from the IRI, or a worse one. */
  setLabels(labels: Map<string, string>): void {
    for (const [id, label] of labels) {
      const node = this.nodes.get(this.alias(id))
      if (node && (!node.labelFromData || node.terminal < 0)) {
        // Marked even when the label is the same text as the guess from the IRI, which it
        // often is in DBpedia: the mark says where the label came from, not that it changed.
        node.labelFromData = true
        node.label = label
        this.version += 1
      }
    }
    this.schedule()
  }

  setPredicateLabels(labels: Map<string, string>): void {
    for (const [iri, label] of labels) {
      this.predicateLabels.set(iri, label)
      const facet = this.facets.link.get(iri)
      if (facet) facet.label = label
    }
    this.version += 1
    this.schedule()
  }

  setClassLabels(labels: Map<string, string>): void {
    for (const [iri, label] of labels) {
      this.classLabels.set(iri, label)
      const facet = this.facets.class.get(iri)
      if (facet) facet.label = label
    }
    this.version += 1
    this.schedule()
  }

  /** Types and their most specific subset, per node. Replaces what the node had. */
  setClasses(types: Map<string, { types: string[]; classes: string[] }>): void {
    for (const [id, t] of types) {
      const node = this.nodes.get(this.alias(id))
      if (!node || node.terminal >= 0) continue
      node.types = t.types
      node.classes = t.classes
      for (const c of node.classes) this.ensureFacet('class', c, this.classLabels.get(c) ?? localName(c), true)
    }
    this.dirty = true
    this.commit()
  }

  predicateLabel(iri: string): string {
    return this.predicateLabels.get(iri) ?? localName(iri)
  }

  setFacetVisible(kind: FacetKind, id: string, visible: boolean): void {
    const f = this.facets[kind].get(id)
    if (!f || f.visible === visible) return
    f.visible = visible
    this.dirty = true
    this.commit(true)
  }

  setFacetAll(kind: FacetKind, visible: boolean): void {
    for (const f of this.facets[kind].values()) f.visible = visible
    this.dirty = true
    this.commit(true)
  }

  /** Shows only this one row of a facet: "only this link type". */
  setFacetOnly(kind: FacetKind, id: string): void {
    for (const f of this.facets[kind].values()) f.visible = f.id === id
    this.dirty = true
    this.commit(true)
  }

  setNodeHidden(id: string, hidden: boolean): void {
    const node = this.nodes.get(id)
    if (!node || node.terminal >= 0) return
    node.hidden = hidden
    if (hidden && this.selection?.kind === 'node' && this.selection.id === id) this.selection = null
    this.dirty = true
    this.commit(true)
  }

  select(selection: Selection): void {
    this.selection = selection
    this.updateHighlight()
    this.version += 1
    this.schedule(true)
  }

  setFocus(focus: GraphModel['focus']): void {
    this.focus = focus
    this.version += 1
    this.schedule(true)
  }

  /** Recomputes visibility if anything changed, then tells subscribers. */
  commit(now = false): void {
    if (this.dirty) {
      this.recompute()
      this.dirty = false
    }
    this.version += 1
    this.schedule(now)
  }

  facetList(kind: FacetKind): Facet[] {
    const list = Array.from(this.facets[kind].values())
    // Numbers in order; the ego network's row, which is not a number, last.
    const order = (f: Facet) => (f.id === EGO_LENGTH ? Infinity : Number(f.id))
    if (kind === 'length' || kind === 'connectivity') return list.sort((a, b) => order(a) - order(b))
    return list.sort((a, b) => b.total - a.total || a.label.localeCompare(b.label))
  }

  get visiblePathCount(): number {
    let n = 0
    for (const p of this.paths) if (p.visible) n += 1
    return n
  }

  /** The visible triples, as N-Triples, for export. */
  visibleTriples(): string[] {
    const out: string[] = []
    const term = (id: string) => {
      const node = this.nodes.get(id)
      if (!node || node.kind === 'iri') return `<${id}>`
      if (node.kind === 'bnode') return '_:b' + id.replace(/[^A-Za-z0-9]/g, '')
      return id.startsWith('"') ? id.replace(/\^\^(.+)$/, '^^<$1>') : JSON.stringify(id)
    }
    for (const rel of this.rels.values()) if (rel.visible) out.push(`${term(rel.s)} <${rel.p}> ${term(rel.o)} .`)
    return out
  }

  private ensureNode(id: string, term: Term): GNode {
    let node = this.nodes.get(id)
    if (!node) {
      node = {
        id,
        kind: term.t,
        label: term.t === 'iri' ? localName(id) : term.t === 'bnode' ? '(blank node)' : term.v,
        labelFromData: term.t === 'lit',
        terminal: -1,
        types: [],
        classes: [],
        sources: new Set(),
        paths: [],
        reaches: new Set(),
        aliases: new Set(),
        hidden: false,
        visible: false,
        shownAt: 0,
      }
      this.nodes.set(id, node)
    }
    return node
  }

  private ensureFacet(kind: FacetKind, id: string, label: string, visible: boolean): Facet {
    let facet = this.facets[kind].get(id)
    if (!facet) {
      facet = { id, label, visible, total: 0, shown: 0 }
      this.facets[kind].set(id, facet)
    }
    return facet
  }

  private recompute(): void {
    const now = performance.now()
    const { length, link, class: cls, connectivity, source } = this.facets

    // Connectivity levels, kept current as paths arrive rather than computed at the end.
    for (const node of this.nodes.values()) {
      if (node.terminal < 0 && node.paths.length) {
        const level = String(node.reaches.size)
        if (!connectivity.has(level)) connectivity.set(level, { id: level, label: level, visible: true, total: 0, shown: 0 })
      }
    }

    const nodeOk = (node: GNode): boolean => {
      if (node.terminal >= 0) return true
      if (node.hidden) return false
      if (node.classes.length === 0) {
        const none = cls.get(NO_CLASS)
        return !none || none.visible
      }
      return node.classes.every(c => cls.get(c)?.visible !== false)
    }

    for (const path of this.paths) {
      let visible = length.get(path.lengthKey)?.visible !== false
      if (visible) {
        let anySource = false
        for (const s of path.sources) if (source.get(s)?.visible !== false) anySource = true
        visible = anySource
      }
      if (visible) {
        for (const r of path.rels) {
          if (link.get(this.rels.get(r)!.p)?.visible === false) {
            visible = false
            break
          }
        }
      }
      if (visible) {
        let maxLevel = -1
        const [first, to] = foundIndices(path)
        // An expanded node that is not an input is subject to the filters like any other.
        const from = path.kind === 'ego' && this.nodes.get(path.nodes[0])!.terminal < 0 ? 0 : first
        for (let i = from; i < to; i += 1) {
          const node = this.nodes.get(path.nodes[i])!
          if (node.terminal >= 0) continue
          if (!nodeOk(node)) {
            visible = false
            break
          }
          maxLevel = Math.max(maxLevel, node.reaches.size)
        }
        if (visible && maxLevel >= 0 && connectivity.get(String(maxLevel))?.visible === false) visible = false
      }
      path.visible = visible
    }

    let structural = false
    for (const rel of this.rels.values()) {
      const visible = rel.paths.some(i => this.paths[i].visible)
      if (visible !== rel.visible) {
        rel.visible = visible
        structural = true
        if (visible) rel.shownAt = now
      }
    }
    for (const node of this.nodes.values()) {
      const visible = node.terminal >= 0 || node.paths.some(i => this.paths[i].visible)
      if (visible !== node.visible) {
        node.visible = visible
        structural = true
        if (visible) node.shownAt = now
      }
    }

    // Counts, as visible/total. Lengths and sources count paths, link types count relations,
    // classes and connectivity count nodes — the same units the original showed.
    for (const f of Object.values(this.facets)) for (const facet of f.values()) facet.total = facet.shown = 0
    for (const path of this.paths) {
      const lf = length.get(path.lengthKey)!
      lf.total += 1
      if (path.visible) lf.shown += 1
      for (const s of path.sources) {
        const sf = source.get(s)
        if (sf) {
          sf.total += 1
          if (path.visible) sf.shown += 1
        }
      }
    }
    for (const rel of this.rels.values()) {
      const f = link.get(rel.p)
      if (f) {
        f.total += 1
        if (rel.visible) f.shown += 1
      }
    }
    let unclassified = 0
    for (const node of this.nodes.values()) {
      if (node.terminal >= 0 || node.paths.length === 0) continue
      const level = connectivity.get(String(node.reaches.size))
      if (level) {
        level.total += 1
        if (node.visible) level.shown += 1
      }
      if (node.classes.length === 0) unclassified += 1
      for (const c of node.classes) {
        const f = cls.get(c)
        if (f) {
          f.total += 1
          if (node.visible) f.shown += 1
        }
      }
    }
    if (unclassified) {
      const none = this.ensureFacet('class', NO_CLASS, '(no class)', true)
      for (const node of this.nodes.values()) {
        if (node.terminal < 0 && node.paths.length && node.classes.length === 0) {
          none.total += 1
          if (node.visible) none.shown += 1
        }
      }
    } else {
      cls.delete(NO_CLASS)
    }
    for (const [id, f] of connectivity) if (f.total === 0) connectivity.delete(id)
    for (const [id, f] of cls) if (f.total === 0 && f.visible) cls.delete(id)

    if (this.selection?.kind === 'node' && !this.nodes.get(this.selection.id)?.visible) this.selection = null
    if (this.selection?.kind === 'rel' && !this.rels.get(this.selection.id)?.visible) this.selection = null
    this.updateHighlight()
    if (structural) this.structure += 1
  }

  private updateHighlight(): void {
    this.highlighted.clear()
    const sel = this.selection
    if (!sel) return
    const pathIdx = sel.kind === 'node' ? this.nodes.get(sel.id)?.paths : this.rels.get(sel.id)?.paths
    // The original highlighted paths through found nodes only: through an input, that is
    // every path, which says nothing.
    if (sel.kind === 'node' && (this.nodes.get(sel.id)?.terminal ?? -1) >= 0) return
    for (const i of pathIdx ?? []) if (this.paths[i].visible) this.highlighted.add(i)
  }

  /**
   * Tells subscribers. Changes from a search are batched to one notification per frame;
   * changes the user makes (`now`) are told at once, so a checkbox the user ticked is
   * re-rendered within the same event rather than flickering back for a frame.
   */
  private schedule(now = false): void {
    if (now) {
      for (const fn of this.listeners) fn()
      return
    }
    if (this.pending) return
    this.pending = true
    const flush = () => {
      this.pending = false
      for (const fn of this.listeners) fn()
    }
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(flush)
    else queueMicrotask(flush)
  }
}
