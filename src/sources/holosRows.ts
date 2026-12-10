import type { Row, Rows, Term } from '@/rdf/terms'

/** A term as holos-wasm returns it from SELECT: RDF/JS shape. */
export interface HolosTerm {
  termType: string
  value: string
  language?: string
  datatype?: { value: string }
}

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

/** A holos-wasm SELECT result as rows. Refuses anything that is not a SELECT. */
export function fromHolosSelect(result: unknown): Rows {
  if (!Array.isArray(result)) throw new Error('not a SELECT query')
  const src = result as Record<string, HolosTerm>[] & { variables?: string[] }
  const rows: Row[] = new Array(src.length)
  for (let i = 0; i < src.length; i += 1) {
    const row: Row = {}
    const r = src[i]
    for (const k in r) row[k] = fromHolosTerm(r[k])
    rows[i] = row
  }
  return { vars: src.variables ?? [], rows }
}
