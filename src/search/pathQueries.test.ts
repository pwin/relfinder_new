/// <reference types="node" />
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { Store } from 'semops-wasm-node'
import { fromHolosSelect } from '@/sources/holosRows'
import { EXAMPLES, WORLD_HISTORY_DATA } from '@/examples'
import { egoInterlinks, egoLinks, rowsToPaths } from './parsePaths'
import { buildEgoLinksQuery, buildEgoQuery, buildPathQuery, countPathQueries, shapesFor, shapesUpTo, type PathQueryOptions } from './pathQueries'

const opts: PathQueryOptions = {
  limit: 100,
  ignoredPredicates: [],
  predicateNamespaces: [],
  ignoredNodes: [],
  avoidCycles: true,
  allowLiterals: false,
}

const E = 'urn:e:'

/** One path of each direction shape the generator can produce, between urn:e:A and urn:e:B. */
const DATA = `
<urn:e:A> <urn:p:direct> <urn:e:B> .
<urn:e:B> <urn:p:back> <urn:e:A> .
<urn:e:A> <urn:p:a1> <urn:e:x> . <urn:e:x> <urn:p:x1> <urn:e:B> .
<urn:e:A> <urn:p:m1> <urn:e:m> . <urn:e:B> <urn:p:m2> <urn:e:m> .
<urn:e:s> <urn:p:s1> <urn:e:A> . <urn:e:s> <urn:p:s2> <urn:e:B> .
<urn:e:A> <urn:p:z1> <urn:e:z1> . <urn:e:z2> <urn:p:z2> <urn:e:z1> . <urn:e:z2> <urn:p:z3> <urn:e:B> .
<urn:e:A> <urn:p:lit> "shared" . <urn:e:B> <urn:p:lit> "shared" .
<urn:e:A> <urn:p:cyc> <urn:e:B> . <urn:e:B> <urn:p:cyc2> <urn:e:A> .
`

function search(store: InstanceType<typeof Store>, maxLength: number, mode: 'relfinder' | 'all', o = opts) {
  const keys = new Set<string>()
  for (const shape of shapesUpTo(maxLength, mode)) {
    const q = buildPathQuery(E + 'A', E + 'B', shape, o)
    const rows = fromHolosSelect(store.query(q, undefined))
    for (const p of rowsToPaths(rows.rows, E + 'A', E + 'B', shape, 'test')) keys.add(p.steps.map(s => s.p.replace('urn:p:', '')).join('/'))
  }
  return keys
}

describe('path shapes', () => {
  it('matches the original RelFinder: 2n shapes for length n, the direction changing at most once', () => {
    for (let n = 1; n <= 6; n += 1) {
      const shapes = shapesFor(n, 'relfinder')
      expect(shapes).toHaveLength(2 * n)
      for (const s of shapes) {
        let changes = 0
        for (let i = 1; i < n; i += 1) if (s.dirs[i] !== s.dirs[i - 1]) changes += 1
        expect(changes).toBeLessThanOrEqual(1)
      }
      expect(new Set(shapes.map(s => s.dirs.join()))).toHaveProperty('size', 2 * n)
    }
  })

  it('in "all" mode gives every direction sequence, straight runs first', () => {
    for (let n = 1; n <= 5; n += 1) {
      const shapes = shapesFor(n, 'all')
      expect(new Set(shapes.map(s => s.dirs.join()))).toHaveProperty('size', 2 ** n)
      expect(new Set(shapes.slice(0, 2).map(s => new Set(s.dirs).size))).toEqual(new Set([1]))
    }
  })

  it('counts queries as pairs × shapes × sources; the original default is 12 per pair', () => {
    expect(countPathQueries(2, 3, 'relfinder', 1)).toBe(12)
    expect(countPathQueries(3, 3, 'relfinder', 1)).toBe(36)
    expect(countPathQueries(2, 3, 'all', 2)).toBe(2 * (2 + 4 + 8))
  })
})

describe('path queries, run against HOLOS (semops-wasm-node)', () => {
  const store = new Store()
  store.loadTurtle(DATA, undefined)

  it('finds the straight and one-turn shapes the original finds', () => {
    const found = search(store, 3, 'relfinder')
    expect(found).toContain('direct')
    expect(found).toContain('back')
    expect(found).toContain('a1/x1') // A → x → B
    expect(found).toContain('m1/m2') // A → m ← B
    expect(found).toContain('s1/s2') // A ← s → B
  })

  it('finds A → z1 ← z2 → B only when every direction sequence is asked for', () => {
    expect(search(store, 3, 'relfinder')).not.toContain('z1/z2/z3')
    expect(search(store, 3, 'all')).toContain('z1/z2/z3')
  })

  it('does not meet at a shared literal unless asked to', () => {
    expect(search(store, 2, 'relfinder')).not.toContain('lit/lit')
    expect(search(store, 2, 'relfinder', { ...opts, allowLiterals: true })).toContain('lit/lit')
  })

  it('does not pass back through an input when avoiding cycles', () => {
    const found = search(store, 3, 'all')
    for (const key of found) expect(key.split('/').filter(p => p.startsWith('cyc')).length).toBeLessThan(2)
  })

  it('leaves out ignored predicates and ignored nodes', () => {
    const found = search(store, 2, 'relfinder', { ...opts, ignoredPredicates: ['urn:p:a1'], ignoredNodes: ['urn:e:m'] })
    expect(found).not.toContain('a1/x1')
    expect(found).not.toContain('m1/m2')
    expect(found).toContain('s1/s2')
  })

  it('keeps to the predicate namespaces given', () => {
    const found = search(store, 2, 'relfinder', { ...opts, predicateNamespaces: ['urn:p:m', 'urn:p:dir'] })
    expect([...found].sort()).toEqual(['direct', 'm1/m2'])
  })

  it('writes each step in its true RDF direction', () => {
    const [shape] = shapesFor(2, 'relfinder').filter(s => s.dirs.join() === '1,-1')
    const rows = fromHolosSelect(store.query(buildPathQuery(E + 'A', E + 'B', shape, opts), undefined))
    const path = rowsToPaths(rows.rows, E + 'A', E + 'B', shape, 'test').find(p => p.steps[0].p === 'urn:p:m1')!
    expect(path.steps).toEqual([
      { s: 'urn:e:A', p: 'urn:p:m1', o: 'urn:e:m' },
      { s: 'urn:e:B', p: 'urn:p:m2', o: 'urn:e:m' },
    ])
    expect(path.nodes).toEqual(['urn:e:A', 'urn:e:m', 'urn:e:B'])
  })
})

describe('ego network queries, run against HOLOS (semops-wasm-node)', () => {
  const store = new Store()
  store.loadTurtle(
    `<urn:e:X> <urn:p:knows> <urn:e:a> ; <urn:p:owns> <urn:e:b> ; <urn:p:name> "Ex"@en , "Ix"@fr ; <urn:p:skip> <urn:e:s> .
     <urn:e:a> <urn:p:near> <urn:e:b> ; <urn:p:near> <urn:e:c> .
     <urn:e:b> <urn:p:backTo> <urn:e:X> .
     <urn:e:y> <urn:p:points> <urn:e:X> .`,
    undefined,
  )
  const egoOpts = { limit: 100, ignoredPredicates: ['urn:p:skip'], predicateNamespaces: [], ignoredNodes: [], language: 'en' }

  it('takes everything the node is the subject of, values in the chosen language included', () => {
    const rows = fromHolosSelect(store.query(buildEgoQuery('urn:e:X', egoOpts), undefined))
    const { paths, neighbours } = egoLinks(rows.rows, 'urn:e:X', 'test')
    expect(paths.map(p => `${p.steps[0].p} ${p.nodes[1]}`).sort()).toEqual(['urn:p:knows urn:e:a', 'urn:p:name "Ex"@en', 'urn:p:owns urn:e:b'])
    // Incoming links (y → X) are not part of it, and neither are ignored link types.
    expect([...neighbours.keys()].sort()).toEqual(['urn:e:a', 'urn:e:b'])
  })

  it('adds the links among the neighbours and back to the node, but not out of the network', () => {
    const { neighbours } = egoLinks(fromHolosSelect(store.query(buildEgoQuery('urn:e:X', egoOpts), undefined)).rows, 'urn:e:X', 'test')
    const rows = fromHolosSelect(store.query(buildEgoLinksQuery('urn:e:X', [...neighbours.keys()], egoOpts), undefined))
    const paths = egoInterlinks(rows.rows, 'urn:e:X', neighbours, 'test')
    expect(paths.map(p => p.steps.map(s => `${s.s}-${s.p}-${s.o}`).join(' / ')).sort()).toEqual([
      'urn:e:X-urn:p:knows-urn:e:a / urn:e:a-urn:p:near-urn:e:b',
      'urn:e:b-urn:p:backTo-urn:e:X',
    ])
    expect(paths.every(p => p.kind === 'ego' && p.a === 'urn:e:X')).toBe(true)
  })
})

// The SPARQL course's data, from a sibling checkout. Skipped where that checkout is absent,
// as turtle-editor-viewer's course tests are.
const TRAIL = 'C:/repos/SPARQL_Course/data/bookshop-trail-1.1.ttl'
describe.skipIf(!existsSync(TRAIL))('the Bookshop Trail example', () => {
  it('connects Ines Calloway, Agnes Varden and Ex Libris within three links', () => {
    const store = new Store()
    store.loadTurtle(readFileSync(TRAIL, 'utf8'), 'https://example.org/bookshop-trail/')
    const B = 'https://example.org/bookshop-trail/'
    const ignored = ['http://www.w3.org/1999/02/22-rdf-syntax-ns#type', 'http://www.opengis.net/ont/geosparql#hasGeometry', 'http://www.opengis.net/ont/geosparql#hasDefaultGeometry', 'http://www.w3.org/2004/02/skos/core#inScheme', 'http://www.w3.org/2002/07/owl#sameAs']
    const inputs = ['author-ines-calloway', 'author-agnes-varden', 'shop-ex-libris']
    const keys = new Set<string>()
    for (let i = 0; i < inputs.length; i++) {
      for (let j = i + 1; j < inputs.length; j++) {
        for (const shape of shapesUpTo(3, 'relfinder')) {
          const q = buildPathQuery(B + inputs[i], B + inputs[j], shape, { ...opts, limit: 20, ignoredPredicates: ignored })
          for (const p of rowsToPaths(fromHolosSelect(store.query(q, undefined)).rows, B + inputs[i], B + inputs[j], shape, 'local')) keys.add(p.key)
        }
      }
    }
    expect(keys.size).toBe(22)
  })
})

// The world-history graph's RelFinder export, from a sibling checkout of pwin/worldHistory
// (the file the example fetches from GitHub). Skipped where that checkout is absent.
const WORLD_HISTORY = new URL('../../../WorldHistory/exports/relfinder-graph.nt', import.meta.url)
describe.skipIf(!existsSync(WORLD_HISTORY))('the world-history example', () => {
  it('connects Gandhi, Nehru, Jinnah and the Partition through episodes, a cause and places', () => {
    const ex = EXAMPLES.find(e => e.id === 'world-history')!
    expect(ex.data).toBe(WORLD_HISTORY_DATA)
    const store = new Store()
    store.loadTurtle(readFileSync(WORLD_HISTORY, 'utf8'), undefined)
    const ignored = ['http://www.w3.org/1999/02/22-rdf-syntax-ns#type', 'http://www.w3.org/2002/07/owl#sameAs', 'http://www.w3.org/2000/01/rdf-schema#label']
    const inputs = ex.terminals.map(t => t.iri)
    const routes = new Set<string>()
    const keys = new Set<string>()
    for (let i = 0; i < inputs.length; i++) {
      for (let j = i + 1; j < inputs.length; j++) {
        for (const shape of shapesUpTo(ex.settings!.maxLength!, ex.settings!.mode!)) {
          const q = buildPathQuery(inputs[i], inputs[j], shape, { ...opts, ignoredPredicates: ignored })
          for (const p of rowsToPaths(fromHolosSelect(store.query(q, undefined)).rows, inputs[i], inputs[j], shape, 'local')) {
            keys.add(p.key)
            routes.add(p.steps.map(s => s.p.replace(/^.*[/#]/, '')).join('/'))
          }
        }
      }
    }
    expect(keys.size).toBe(14)
    expect(routes).toContain('isAbout/isAbout') // an episode that discusses two of them
    expect(routes).toContain('isAbout/isAbout/ledTo') // episode 280: Jinnah, and Direct Action Day, which led to Partition
    expect(routes).toContain('hasPlaceOfBirth/isGeoContainedIn/occursIn') // born where Partition happened
  })
})

describe('the Middlemarch example', () => {
  const store = new Store()
  store.loadTurtle(readFileSync(new URL('../../public/examples/middlemarch.ttl', import.meta.url), 'utf8'), 'file:///middlemarch.ttl')
  const M = 'https://example.org/middlemarch/'
  const routes = (from: string, to: string, mode: 'relfinder' | 'all') => {
    const found = new Set<string>()
    for (const shape of shapesUpTo(4, mode)) {
      const q = buildPathQuery(M + from, M + to, shape, { ...opts, ignoredPredicates: ['http://www.w3.org/1999/02/22-rdf-syntax-ns#type'] })
      const rows = fromHolosSelect(store.query(q, undefined))
      for (const p of rowsToPaths(rows.rows, M + from, M + to, shape, 'local')) found.add(p.nodes.map(n => n.replace(M, '')).join(' > '))
    }
    return found
  }

  it('finds how Stone Court passed from Featherstone to Bulstrode', () => {
    expect(routes('MaryGarth', 'StoneCourt', 'relfinder')).toContain('MaryGarth > LastWill > StoneCourt')
    expect(routes('PeterFeatherstone', 'NicholasBulstrode', 'relfinder')).toContain('PeterFeatherstone > JoshuaRigg > SaleOfStoneCourt > NicholasBulstrode')
  })

  it('finds the money trail only when every direction pattern is asked for', () => {
    // Will → his mother → her mother ← her second husband → the estate: two changes of direction.
    const trail = 'WillLadislaw > SarahDunkirk > MrsDunkirk > NicholasBulstrode > StoneCourt'
    expect(routes('WillLadislaw', 'StoneCourt', 'relfinder')).not.toContain(trail)
    expect(routes('WillLadislaw', 'StoneCourt', 'all')).toContain(trail)
  })
})
