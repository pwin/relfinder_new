import { nodeKey, type Row, type Term } from '@/rdf/terms'
import { nodeVar, predVar, type PathShape } from './pathQueries'

/** A triple on a path, in its real RDF direction. */
export interface Step {
  s: string
  p: string
  o: string
}

export interface FoundPath {
  /**
   * `path` joins two inputs. `ego` belongs to the ego network of an input given twice: it
   * starts at that input and everything after it is a found node, the last one included.
   */
  kind?: 'path' | 'ego'
  /** The steps written out; two queries that find the same path give the same key. */
  key: string
  a: string
  b: string
  /** Node ids from `a` to `b`, inclusive. */
  nodes: string[]
  /** The terms behind the found node ids (the intermediates; for `ego`, every node after the first). */
  terms: Term[]
  steps: Step[]
}

/**
 * Rows of one path query, as paths.
 *
 * `alias` maps a source's own IRI for an input back to the IRI the user chose, so that the
 * same person found in DBpedia and in Wikidata is one node, not two.
 */
export function rowsToPaths(
  rows: Row[],
  a: string,
  b: string,
  shape: PathShape,
  sourceId: string,
  alias: (id: string) => string = id => id,
): FoundPath[] {
  const out: FoundPath[] = []
  const n = shape.length
  for (const row of rows) {
    const nodes: string[] = [alias(a)]
    const terms: Term[] = []
    let ok = true
    for (let i = 1; i < n; i += 1) {
      const term = row[nodeVar(i)]
      if (!term) {
        ok = false
        break
      }
      terms.push(term)
      nodes.push(alias(nodeKey(term, sourceId)))
    }
    if (!ok) continue
    nodes.push(alias(b))

    const steps: Step[] = []
    for (let i = 1; i <= n; i += 1) {
      const p = row[predVar(i)]
      if (!p || p.t !== 'iri') {
        ok = false
        break
      }
      const from = nodes[i - 1]
      const to = nodes[i]
      steps.push(shape.dirs[i - 1] === 1 ? { s: from, p: p.v, o: to } : { s: to, p: p.v, o: from })
    }
    if (!ok) continue
    out.push({ key: steps.map(s => `${s.s} ${s.p} ${s.o}`).join(' | '), a: nodes[0], b: nodes[n], nodes, terms, steps })
  }
  return out
}

const egoKey = (steps: Step[]) => 'ego|' + steps.map(s => `${s.s} ${s.p} ${s.o}`).join(' | ')

/**
 * The rows of `buildEgoQuery` as one-step paths, X → p → n, and the resource neighbours with
 * the links that reach them, for `egoInterlinks`.
 */
export function egoLinks(
  rows: Row[],
  x: string,
  sourceId: string,
  alias: (id: string) => string = id => id,
): { paths: FoundPath[]; neighbours: Map<string, string[]> } {
  const paths: FoundPath[] = []
  const neighbours = new Map<string, string[]>()
  const ego = alias(x)
  for (const row of rows) {
    const p = row.p
    const n = row.n
    if (!p || p.t !== 'iri' || !n) continue
    const id = alias(nodeKey(n, sourceId))
    const steps = [{ s: ego, p: p.v, o: id }]
    paths.push({ kind: 'ego', key: egoKey(steps), a: ego, b: id, nodes: [ego, id], terms: [n], steps })
    if (n.t === 'iri') neighbours.set(n.v, [...(neighbours.get(n.v) ?? []), p.v])
  }
  return { paths, neighbours }
}

/**
 * The rows of `buildEgoLinksQuery` as paths. A link from neighbour A to neighbour B becomes
 * X → A → B, once for each link by which X reaches A, so it is shown only while A's own link
 * to X is. A link from A back to X is the one-step path A → X.
 */
export function egoInterlinks(
  rows: Row[],
  x: string,
  neighbours: Map<string, string[]>,
  sourceId: string,
  alias: (id: string) => string = id => id,
): FoundPath[] {
  const out: FoundPath[] = []
  const ego = alias(x)
  for (const row of rows) {
    const a = row.a
    const q = row.q
    const b = row.b
    if (!a || a.t !== 'iri' || !q || q.t !== 'iri' || !b || b.t !== 'iri') continue
    const A = alias(nodeKey(a, sourceId))
    if (b.v === x) {
      const steps = [{ s: A, p: q.v, o: ego }]
      out.push({ kind: 'ego', key: egoKey(steps), a: ego, b: A, nodes: [ego, A], terms: [a], steps })
      continue
    }
    const B = alias(nodeKey(b, sourceId))
    for (const p of neighbours.get(a.v) ?? []) {
      const steps = [
        { s: ego, p, o: A },
        { s: A, p: q.v, o: B },
      ]
      out.push({ kind: 'ego', key: egoKey(steps), a: ego, b: B, nodes: [ego, A, B], terms: [a, b], steps })
    }
  }
  return out
}
