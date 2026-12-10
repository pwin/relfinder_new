import type { QueryResult, SelectRow, Term as HolosTerm } from 'semops-wasm'
import type { Row, Rows, Term } from '@/rdf/terms'

// HOLOS returns SELECT rows as RDF/JS-shaped terms. The shapes are SemOps System's own
// declarations (semops-wasm 0.34.2 and later), so they are not repeated here.

const XSD_STRING = 'http://www.w3.org/2001/XMLSchema#string'

export function fromHolosTerm(term: HolosTerm): Term {
  switch (term.termType) {
    case 'NamedNode':
      return { t: 'iri', v: term.value }
    case 'BlankNode':
      return { t: 'bnode', v: term.value }
    case 'Literal': {
      const lit: Term = { t: 'lit', v: term.value }
      if (term.language) lit.lang = term.language
      else if (term.datatype && term.datatype.value !== XSD_STRING) lit.dt = term.datatype.value
      return lit
    }
    default:
      // RDF 1.2 triple terms: kept as text, since a path cannot pass through one anyway.
      return { t: 'lit', v: String(term.value ?? '') }
  }
}

/** A HOLOS SELECT result as rows. Refuses anything that is not a SELECT. */
export function fromHolosSelect(result: QueryResult): Rows {
  if (!Array.isArray(result) || (result.length > 0 && typeof result[0] === 'string')) {
    throw new Error('not a SELECT query')
  }
  const src = result as SelectRow[] & { variables?: string[] }
  const rows: Row[] = new Array(src.length)
  for (let i = 0; i < src.length; i += 1) {
    const row: Row = {}
    const r = src[i]
    for (const k in r) row[k] = fromHolosTerm(r[k])
    rows[i] = row
  }
  return { vars: src.variables ?? [], rows }
}
