import { describe, expect, it } from 'vitest'
import type { FoundPath } from '@/search/parsePaths'
import { GraphModel } from './graphModel'

/** A path from steps written as "s p o" strings; the first subject is `a` and the last node is `b`. */
function path(a: string, b: string, nodes: string[], preds: string[]): FoundPath {
  const all = [a, ...nodes, b]
  const steps = preds.map((p, i) => ({ s: all[i], p, o: all[i + 1] }))
  return {
    key: steps.map(s => `${s.s} ${s.p} ${s.o}`).join(' | '),
    a,
    b,
    nodes: all,
    terms: nodes.map(v => ({ t: 'iri' as const, v })),
    steps,
  }
}

function model() {
  const m = new GraphModel()
  m.setTerminals([
    { iri: 'A', label: 'A' },
    { iri: 'B', label: 'B' },
    { iri: 'C', label: 'C' },
  ])
  m.addPaths(
    [
      path('A', 'B', [], ['knows']),
      path('A', 'B', ['x'], ['worksFor', 'employs']),
      path('A', 'B', ['y'], ['knows', 'knows']),
      path('A', 'C', ['x'], ['worksFor', 'locatedIn']),
      path('B', 'C', ['x', 'z'], ['memberOf', 'partOf', 'near']),
    ],
    'src1',
  )
  return m
}

describe('GraphModel', () => {
  it('counts each facet in the units the original used', () => {
    const m = model()
    const len = Object.fromEntries(m.facetList('length').map(f => [f.id, f.total]))
    expect(len).toEqual({ '1': 1, '2': 3, '3': 1 })
    // Relations, not paths: "knows" appears on A→B and on A→y→B (two relations: A→y, y→B).
    expect(m.facets.link.get('knows')!.total).toBe(3)
    // x reaches A, B and C; y reaches A and B; z reaches B and C.
    expect(Object.fromEntries(m.facetList('connectivity').map(f => [f.id, f.total]))).toEqual({ '2': 2, '3': 1 })
  })

  it('hides every path that uses a hidden link type, and the nodes left with no visible path', () => {
    const m = model()
    m.setFacetVisible('link', 'worksFor', false)
    expect(m.paths.filter(p => p.visible).map(p => p.idx)).toEqual([0, 2, 4])
    expect(m.nodes.get('x')!.visible).toBe(true) // still on B→x→z→C
    m.setFacetVisible('link', 'memberOf', false)
    expect(m.nodes.get('x')!.visible).toBe(false)
    expect(m.nodes.get('A')!.visible).toBe(true) // inputs always show
  })

  it('hides a path when the highest connectivity level on it is hidden', () => {
    const m = model()
    m.setFacetVisible('connectivity', '3', false)
    // Every path through x (level 3) goes; A→y→B (level 2) and the direct link stay.
    expect(m.paths.filter(p => p.visible).map(p => p.idx)).toEqual([0, 2])
  })

  it('hides paths by length and by hidden node', () => {
    const m = model()
    m.setFacetVisible('length', '2', false)
    expect(m.paths.filter(p => p.visible).map(p => p.idx)).toEqual([0, 4])
    m.setFacetVisible('length', '2', true)
    m.setNodeHidden('y', true)
    expect(m.paths[2].visible).toBe(false)
    expect(m.paths[1].visible).toBe(true)
  })

  it('groups by most specific class and hides paths through a hidden class', () => {
    const m = model()
    m.setClasses(new Map([['x', { types: ['Person', 'Agent'], classes: ['Person'] }]]))
    expect(m.facets.class.has('Person')).toBe(true)
    expect(m.facets.class.has('Agent')).toBe(false)
    expect(m.facets.class.get('')!.total).toBe(2) // y and z have no class
    m.setFacetVisible('class', 'Person', false)
    expect(m.paths.filter(p => p.visible).map(p => p.idx)).toEqual([0, 2])
  })

  it('keeps one path when two sources find it, and shows it while either source is shown', () => {
    const m = model()
    expect(m.addPaths([path('A', 'B', ['x'], ['worksFor', 'employs'])], 'src2')).toBe(0)
    expect(m.paths[1].sources).toEqual(new Set(['src1', 'src2']))
    m.setFacetVisible('source', 'src1', false)
    expect(m.paths.filter(p => p.visible).map(p => p.idx)).toEqual([1])
  })

  it('applies the "graph is full" rule to link types and lengths first seen after the threshold', () => {
    const m = model()
    m.autoHideAfter = 5
    m.addPaths([path('A', 'C', ['q'], ['owns', 'near'])], 'src1')
    expect(m.facets.link.get('owns')!.visible).toBe(false)
    expect(m.facets.link.get('near')!.visible).toBe(true) // already known
    expect(m.paths.at(-1)!.visible).toBe(false)
    m.addPaths([path('A', 'C', ['q', 'r', 's'], ['near', 'near', 'near', 'near'])], 'src1')
    expect(m.facets.length.get('4')!.visible).toBe(false)
    expect(m.autoHidden).toBe(2)
  })

  it('highlights visible paths through a selected found node, but not through an input', () => {
    const m = model()
    m.select({ kind: 'node', id: 'x' })
    expect([...m.highlighted].sort()).toEqual([1, 3, 4])
    m.select({ kind: 'node', id: 'A' })
    expect(m.highlighted.size).toBe(0)
  })

  it('files an ego network under its own length, and filters its neighbours like any found node', () => {
    const m = new GraphModel()
    m.setTerminals([{ iri: 'X', label: 'X' }])
    const ego = (n: string, p: string): FoundPath => ({
      kind: 'ego',
      key: `ego|X ${p} ${n}`,
      a: 'X',
      b: n,
      nodes: ['X', n],
      terms: [{ t: 'iri', v: n }],
      steps: [{ s: 'X', p, o: n }],
    })
    const between: FoundPath = {
      kind: 'ego',
      key: 'ego|X knows n1 | n1 near n2',
      a: 'X',
      b: 'n2',
      nodes: ['X', 'n1', 'n2'],
      terms: [
        { t: 'iri', v: 'n1' },
        { t: 'iri', v: 'n2' },
      ],
      steps: [
        { s: 'X', p: 'knows', o: 'n1' },
        { s: 'n1', p: 'near', o: 'n2' },
      ],
    }
    m.addPaths([ego('n1', 'knows'), ego('n2', 'owns'), between], 'local')
    expect(m.facetList('length').map(f => f.id)).toEqual(['ego'])
    expect(m.nodes.get('n1')!.reaches).toEqual(new Set(['X']))
    // The link among the neighbours shows only while the link that reaches it from X does.
    m.setFacetVisible('link', 'knows', false)
    expect(m.rels.get('n1 near n2')!.visible).toBe(false)
    expect(m.nodes.get('n2')!.visible).toBe(true)
    m.setFacetVisible('link', 'knows', true)
    m.setClasses(new Map([['n2', { types: ['Place'], classes: ['Place'] }]]))
    m.setFacetVisible('class', 'Place', false)
    expect(m.nodes.get('n2')!.visible).toBe(false)
    expect(m.nodes.get('n1')!.visible).toBe(true)
  })

  it('treats a double-clicked found node as part of its own ego network', () => {
    const m = model()
    m.addPaths([{ kind: 'ego', key: 'ego|x near q', a: 'x', b: 'q', nodes: ['x', 'q'], terms: [{ t: 'iri', v: 'q' }], steps: [{ s: 'x', p: 'near', o: 'q' }] }], 'src1')
    // q is reached from no input, so its connectivity is 0; hiding x hides x's ego network too.
    expect(m.nodes.get('q')!.reaches.size).toBe(0)
    m.setNodeHidden('x', true)
    expect(m.nodes.get('q')!.visible).toBe(false)
  })

  it('maps a source IRI onto the input it stands for', () => {
    const m = model()
    m.addAlias('wd:Q1', 'A')
    expect(m.alias('wd:Q1')).toBe('A')
    expect(m.nodes.get('A')!.aliases.has('wd:Q1')).toBe(true)
  })
})
