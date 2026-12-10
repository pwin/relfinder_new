import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@/search/engine'
import { normaliseDataUrl, readLink, shareUrl } from './links'

const TRAIL = 'https://raw.githubusercontent.com/pwin/SPARQL_Course/main/data/bookshop-trail-1.1.ttl'

describe('readLink', () => {
  it('ignores an address with none of its parameters', () => {
    expect(readLink('?debug', '')).toBeUndefined()
    expect(readLink('', '')).toBeUndefined()
  })

  it("takes data from data= and turtle-editor-viewer's dot=, and a GitHub page address as the raw file", () => {
    const link = readLink(`?dot=${encodeURIComponent('https://github.com/pwin/SPARQL_Course/blob/main/data/bookshop-trail-1.1.ttl')}&data=https://example.org/b.nt`, '')!
    expect(link.data).toEqual([TRAIL, 'https://example.org/b.nt'])
    expect(link.run).toBeUndefined()
  })

  it('refuses data that is not an http(s) address', () => {
    expect(readLink('?data=file:///etc/passwd&data=javascript:alert(1)', '')!.data).toEqual([])
  })

  it('reads inputs as IRIs, prefixed names, or with a label and a source', () => {
    const link = readLink('?t=mm:StoneCourt&t=' + encodeURIComponent('https://example.org/x~X marks~local') + '&input=not a name', '')!
    expect(link.terminals).toEqual([
      { iri: 'https://example.org/middlemarch/StoneCourt', label: '', sourceId: '' },
      { iri: 'https://example.org/x', label: 'X marks', sourceId: 'local' },
    ])
  })

  it('keeps an input given twice, and reads ego= as that', () => {
    expect(readLink('?t=bt:shop-inkwell&t=bt:shop-inkwell', '')!.terminals).toHaveLength(2)
    const link = readLink('?ego=mm:StoneCourt~Stone Court&egolimit=50', '')!
    expect(link.terminals.map(t => [t.iri, t.label])).toEqual([
      ['https://example.org/middlemarch/StoneCourt', 'Stone Court'],
      ['https://example.org/middlemarch/StoneCourt', 'Stone Court'],
    ])
    expect(link.egoLimit).toBe(50)
  })

  it("knows the courses' Bookshop Trail prefix", () => {
    expect(readLink('?t=bt:shop-inkwell', '')!.terminals[0].iri).toBe('https://example.org/bookshop-trail/shop-inkwell')
  })

  it('keeps numbers in range and modes to the two that exist', () => {
    const link = readLink('?len=9&limit=0&mode=sideways&run=0', '')!
    expect(link.maxLength).toBe(6)
    expect(link.limit).toBe(1)
    expect(link.mode).toBeUndefined()
    expect(link.run).toBe(false)
  })

  it('still reads the older fragment links', () => {
    const link = readLink('', '#t=urn:a~A~dbpedia&t=urn:b~B~dbpedia&src=dbpedia&len=2&run=1')!
    expect(link.terminals.map(t => t.label)).toEqual(['A', 'B'])
    expect(link.sourceIds).toEqual(['dbpedia'])
    expect(link.maxLength).toBe(2)
    expect(link.run).toBe(true)
  })

  it('reads what shareUrl writes', () => {
    const settings = { ...DEFAULT_SETTINGS, maxLength: 4, mode: 'all' as const, limit: 50, ignoredLinks: ['http://www.w3.org/2002/07/owl#sameAs'] }
    const url = shareUrl(
      'https://semantechs.co.uk/relfinder/',
      [
        { iri: 'https://example.org/bookshop-trail/author-ines-calloway', label: 'Ines Calloway', sourceId: 'local' },
        { iri: 'https://example.org/bookshop-trail/shop-ex-libris', label: 'Ex Libris', sourceId: 'local' },
      ],
      [{ endpoint: 'https://dbpedia.org/sparql', name: 'DBpedia' }],
      [TRAIL],
      settings,
    )
    const link = readLink(new URL(url).search, '')!
    expect(link.data).toEqual([TRAIL])
    expect(link.endpoints).toEqual([{ url: 'https://dbpedia.org/sparql', name: 'DBpedia' }])
    expect(link.terminals.map(t => t.label)).toEqual(['Ines Calloway', 'Ex Libris'])
    expect(link).toMatchObject({ maxLength: 4, mode: 'all', limit: 50, run: true, ignoredLinks: settings.ignoredLinks })
  })
})

describe('normaliseDataUrl', () => {
  it('leaves other addresses alone', () => {
    expect(normaliseDataUrl(' https://example.org/data.ttl ')).toBe('https://example.org/data.ttl')
    expect(normaliseDataUrl(TRAIL)).toBe(TRAIL)
  })
})
