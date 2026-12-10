import { sparqlIri, sparqlString } from '@/rdf/terms'

/**
 * Which way each link points, walking from the first input towards the second: `1` means the
 * walk follows the triple from subject to object, `-1` means it goes against it.
 */
export type Dir = 1 | -1

export interface PathShape {
  length: number
  dirs: Dir[]
}

/**
 * - `relfinder`: the original's four families, in which the direction changes at most once:
 *   A→…→B, A←…←B, A→…→m←…←B and A←…←m→…→B. 2n shapes for length n.
 * - `all`: every sequence of directions, 2^n shapes for length n. Finds A→x←y→B, which the
 *   original never asked for, at the cost of more queries from length 3 up.
 */
export type ShapeMode = 'relfinder' | 'all'

export function shapesFor(length: number, mode: ShapeMode): PathShape[] {
  const out: PathShape[] = []
  const push = (dirs: Dir[]) => out.push({ length, dirs })
  if (mode === 'all') {
    for (let bits = 0; bits < 1 << length; bits += 1) {
      push(Array.from({ length }, (_, i) => ((bits >> (length - 1 - i)) & 1 ? -1 : 1)))
    }
    // Straight runs first: they are the original's "direct" queries, usually the fastest to
    // answer, and the ones a reader expects to see first.
    return out.sort((a, b) => changes(a.dirs) - changes(b.dirs))
  }
  push(Array(length).fill(1))
  push(Array(length).fill(-1))
  for (let a = 1; a < length; a += 1) {
    push([...Array(a).fill(1), ...Array(length - a).fill(-1)])
    push([...Array(a).fill(-1), ...Array(length - a).fill(1)])
  }
  return out
}

function changes(dirs: Dir[]): number {
  let n = 0
  for (let i = 1; i < dirs.length; i += 1) if (dirs[i] !== dirs[i - 1]) n += 1
  return n
}

/** All shapes up to `maxLength`, shortest first. */
export function shapesUpTo(maxLength: number, mode: ShapeMode): PathShape[] {
  const out: PathShape[] = []
  for (let n = 1; n <= maxLength; n += 1) out.push(...shapesFor(n, mode))
  return out
}

export interface PathQueryOptions {
  limit: number
  ignoredPredicates: string[]
  /** If non-empty, every predicate on the path must start with one of these. */
  predicateNamespaces: string[]
  /** Never pass through these. The original had this option but never applied it. */
  ignoredNodes: string[]
  /** Intermediates may not be either input, nor repeat. The original's `avoidCycles = 2`. */
  avoidCycles: boolean
  /** Let two resources meet at a shared literal (the same year, the same name). Off in the original. */
  allowLiterals: boolean
}

/** `?p1` … `?pn` for the links and `?n1` … `?n(n-1)` for the resources between. */
export const predVar = (i: number) => `p${i}`
export const nodeVar = (i: number) => `n${i}`

/**
 * One SELECT for one shape between two inputs.
 *
 * The same contract as the original's builder — one shape per query, literals and cycles
 * filtered out, a LIMIT — so that short shapes answer first and a slow shape holds up nothing
 * but itself. Differences: `NOT IN` instead of a chain of `!=`, an explicit projection in path
 * order instead of `SELECT *`, and `DISTINCT`, since an endpoint that returns the same path
 * twice spends the LIMIT on it twice.
 */
export function buildPathQuery(a: string, b: string, shape: PathShape, opts: PathQueryOptions): string {
  const n = shape.length
  const node = (i: number) => (i === 0 ? sparqlIri(a) : i === n ? sparqlIri(b) : '?' + nodeVar(i))
  const patterns: string[] = []
  for (let i = 1; i <= n; i += 1) {
    const from = node(i - 1)
    const to = node(i)
    const p = '?' + predVar(i)
    patterns.push(shape.dirs[i - 1] === 1 ? `${from} ${p} ${to} .` : `${to} ${p} ${from} .`)
  }

  const filters: string[] = []
  const ignoredPreds = opts.ignoredPredicates.map(sparqlIri).join(', ')
  const namespaces = opts.predicateNamespaces.map(sparqlString)
  for (let i = 1; i <= n; i += 1) {
    const p = '?' + predVar(i)
    if (ignoredPreds) filters.push(`${p} NOT IN (${ignoredPreds})`)
    if (namespaces.length) {
      filters.push('(' + namespaces.map(ns => `STRSTARTS(STR(${p}), ${ns})`).join(' || ') + ')')
    }
  }
  const excluded = [...(opts.avoidCycles ? [a, b] : []), ...opts.ignoredNodes].map(sparqlIri)
  for (let i = 1; i < n; i += 1) {
    const v = '?' + nodeVar(i)
    if (!opts.allowLiterals) filters.push(`!isLiteral(${v})`)
    if (excluded.length) filters.push(`${v} NOT IN (${excluded.join(', ')})`)
    if (opts.avoidCycles) for (let j = i + 1; j < n; j += 1) filters.push(`${v} != ?${nodeVar(j)}`)
  }

  const vars: string[] = []
  for (let i = 1; i <= n; i += 1) {
    vars.push('?' + predVar(i))
    if (i < n) vars.push('?' + nodeVar(i))
  }
  const filter = filters.length ? ` FILTER(${filters.join(' && ')})` : ''
  return `SELECT DISTINCT ${vars.join(' ')} WHERE { ${patterns.join(' ')}${filter} } LIMIT ${opts.limit}`
}

export interface EgoQueryOptions {
  limit: number
  ignoredPredicates: string[]
  predicateNamespaces: string[]
  ignoredNodes: string[]
  /** Literal values in other languages are left out; empty keeps them all. */
  language: string
}

function predicateFilters(v: string, opts: { ignoredPredicates: string[]; predicateNamespaces: string[] }): string[] {
  const out: string[] = []
  if (opts.ignoredPredicates.length) out.push(`${v} NOT IN (${opts.ignoredPredicates.map(sparqlIri).join(', ')})`)
  if (opts.predicateNamespaces.length) {
    out.push('(' + opts.predicateNamespaces.map(ns => `STRSTARTS(STR(${v}), ${sparqlString(ns)})`).join(' || ') + ')')
  }
  return out
}

/**
 * The first half of an ego network: everything the node is the subject of. `?p` is the link
 * and `?n` the thing it leads to, which may be a value as well as a resource.
 */
export function buildEgoQuery(x: string, opts: EgoQueryOptions): string {
  const filters = [...predicateFilters('?p', opts), `?n != ${sparqlIri(x)}`]
  if (opts.ignoredNodes.length) filters.push(`?n NOT IN (${opts.ignoredNodes.map(sparqlIri).join(', ')})`)
  if (opts.language) filters.push(`(!isLiteral(?n) || lang(?n) = "" || langMatches(lang(?n), ${sparqlString(opts.language)}))`)
  return `SELECT DISTINCT ?p ?n WHERE { ${sparqlIri(x)} ?p ?n . FILTER(${filters.join(' && ')}) } LIMIT ${opts.limit}`
}

/**
 * The second half: the links among the node's neighbours, and from them back to the node.
 * Both ends are bound by VALUES, so this asks only about the resources already found.
 */
export function buildEgoLinksQuery(x: string, neighbours: string[], opts: EgoQueryOptions): string {
  const subjects = neighbours.map(sparqlIri).join(' ')
  const objects = [x, ...neighbours].map(sparqlIri).join(' ')
  const filters = [...predicateFilters('?q', opts), '?a != ?b']
  return `SELECT DISTINCT ?a ?q ?b WHERE { VALUES ?a { ${subjects} } VALUES ?b { ${objects} } ?a ?q ?b . FILTER(${filters.join(' && ')}) } LIMIT ${opts.limit}`
}

/** How many path queries a search will send: pairs × shapes × sources. */
export function countPathQueries(terminals: number, maxLength: number, mode: ShapeMode, sources: number, egos = 0): number {
  const pairs = (terminals * (terminals - 1)) / 2
  // Each ego network is two queries: the node's own links, then the links among its neighbours.
  return (pairs * shapesUpTo(maxLength, mode).length + egos * 2) * sources
}
