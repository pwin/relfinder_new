import { sparqlIri, sparqlString, type Rows } from '@/rdf/terms'
import type { SourceConfig } from '@/sources/types'

/**
 * Labels, classes and `owl:sameAs`, fetched in batches.
 *
 * The original asked `SELECT ?property ?hasValue WHERE { <uri> ?property ?hasValue }` once
 * for every element on screen, and a second query per node for its class. Here one query
 * carries up to BATCH resources in a VALUES block and asks only for what the graph needs;
 * the full description of a resource is fetched when someone clicks it.
 */

export const BATCH = 80

const values = (iris: string[]) => iris.map(sparqlIri).join(' ')

function languageFilter(source: SourceConfig, v: string): string {
  return source.language ? ` FILTER(lang(${v}) = "" || langMatches(lang(${v}), ${sparqlString(source.language)}))` : ''
}

export function labelQuery(source: SourceConfig, iris: string[]): string {
  return (
    `SELECT ?s ?lp ?l WHERE { VALUES ?s { ${values(iris)} } VALUES ?lp { ${values(source.labelPredicates)} } ` +
    `?s ?lp ?l . FILTER(isLiteral(?l))${languageFilter(source, '?l')} }`
  )
}

/** The best label per resource: preferred language, then untagged, then the first label property listed. */
export function pickLabels(source: SourceConfig, rows: Rows['rows']): Map<string, string> {
  const best = new Map<string, { label: string; score: number }>()
  const lang = source.language.toLowerCase()
  for (const row of rows) {
    const l = row.l
    if (!row.s || !l || l.t !== 'lit') continue
    const tag = (l.lang ?? '').toLowerCase()
    const langScore = lang && tag === lang ? 2 : lang && tag.startsWith(lang + '-') ? 1.5 : tag === '' ? 1 : 0
    const predRank = source.labelPredicates.indexOf(row.lp?.v ?? '')
    const score = langScore * 100 - Math.max(predRank, 0)
    const prev = best.get(row.s.v)
    if (!prev || score > prev.score) best.set(row.s.v, { label: l.v, score })
  }
  return new Map(Array.from(best, ([k, v]) => [k, v.label]))
}

export function typeQuery(source: SourceConfig, iris: string[]): string {
  const ns = source.classNamespaces.map(n => `STRSTARTS(STR(?c), ${sparqlString(n)})`).join(' || ')
  return (
    `SELECT ?s ?c WHERE { VALUES ?s { ${values(iris)} } ?s ${sparqlIri(source.typePredicate)} ?c . ` +
    `FILTER(isIRI(?c)${ns ? ` && (${ns})` : ''}) }`
  )
}

export function superClassQuery(source: SourceConfig, classes: string[]): string {
  return (
    `SELECT ?c ?super WHERE { VALUES ?c { ${values(classes)} } ?c ${sparqlIri(source.subClassPredicate)} ?super . ` +
    `FILTER(isIRI(?super) && ?super != ?c) }`
  )
}

/**
 * The most specific of a resource's types.
 *
 * DBpedia states every superclass as a type too (dbo:Scientist, dbo:Person, dbo:Agent), so
 * grouping by every type would put each scientist in three rows of the class filter. The
 * original kept a type "with no subclasses anywhere in the store" and took whichever came back
 * first; this keeps each type that is not an ancestor of another of the same resource's types.
 */
export function mostSpecific(types: string[], supers: Map<string, Set<string>>): string[] {
  if (types.length < 2) return types
  const ancestors = new Set<string>()
  for (const t of types) {
    const stack = [...(supers.get(t) ?? [])]
    const seen = new Set<string>()
    while (stack.length) {
      const c = stack.pop()!
      if (seen.has(c)) continue
      seen.add(c)
      ancestors.add(c)
      for (const s of supers.get(c) ?? []) stack.push(s)
    }
  }
  const kept = types.filter(t => !ancestors.has(t))
  return kept.length ? kept : types
}

export function sameAsQuery(source: SourceConfig, iri: string, namespace: string, bothWays: boolean): string {
  const sameAs = sparqlIri(source.sameAsPredicate)
  const forward = `{ ${sparqlIri(iri)} ${sameAs} ?x }`
  const pattern = bothWays ? `{ ?x ${sameAs} ${sparqlIri(iri)} } UNION ${forward}` : forward
  return `SELECT ?x WHERE { ${pattern} FILTER(isIRI(?x) && STRSTARTS(STR(?x), ${sparqlString(namespace)})) } LIMIT 1`
}

export function detailsQuery(iri: string): string {
  return `SELECT ?p ?o WHERE { ${sparqlIri(iri)} ?p ?o } LIMIT 400`
}

/** Where a predicate's label lives, if not on the predicate itself (Wikidata's `wdt:` → `wd:`). */
export function labelSubjectFor(source: SourceConfig, predicate: string): string {
  for (const [from, to] of source.predicateLabelMap) if (predicate.startsWith(from)) return to + predicate.slice(from.length)
  return predicate
}
