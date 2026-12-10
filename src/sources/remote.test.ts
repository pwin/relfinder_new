import { afterEach, describe, expect, it, vi } from 'vitest'
import { configureCache } from './cache'
import { remoteSelect } from './remote'
import { presetSource } from './types'

const ANSWER = { head: { vars: ['s'] }, results: { bindings: [{ s: { type: 'uri', value: 'urn:a' }, l: { type: 'literal', value: 'A', 'xml:lang': 'en' } }] } }
const source = { ...presetSource('generic', 'g', '#000'), endpoint: 'https://example.org/sparql' }
const ok = () => new Response(JSON.stringify(ANSWER), { status: 200 })

configureCache({ enabled: false })
afterEach(() => vi.unstubAllGlobals())

describe('remoteSelect', () => {
  it('asks again after a gateway error, and converts the answer', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response('<h1>502 Bad Gateway</h1>', { status: 502 })).mockResolvedValueOnce(ok())
    vi.stubGlobal('fetch', fetch)
    const out = await remoteSelect(source, 'SELECT * WHERE { ?s ?p ?o }', new AbortController().signal)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(out.rows.rows[0]).toEqual({ s: { t: 'iri', v: 'urn:a' }, l: { t: 'lit', v: 'A', lang: 'en' } })
  })

  it('does not ask again after a refusal, and reports only the readable text', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('<html><body><h1>Syntax error</h1></body></html>', { status: 400 }))
    vi.stubGlobal('fetch', fetch)
    await expect(remoteSelect(source, 'SELECT', new AbortController().signal)).rejects.toThrow('HTTP 400: Syntax error')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('sends short queries as GET and long ones as a form POST, neither needing a CORS preflight', async () => {
    const fetch = vi.fn().mockImplementation(() => Promise.resolve(ok()))
    vi.stubGlobal('fetch', fetch)
    await remoteSelect(source, 'SELECT * WHERE { ?s ?p ?o } LIMIT 1', new AbortController().signal)
    await remoteSelect(source, `SELECT * WHERE { VALUES ?s { ${'<urn:x> '.repeat(400)}} }`, new AbortController().signal)
    const [getUrl, get] = fetch.mock.calls[0]
    const [postUrl, post] = fetch.mock.calls[1]
    expect(get.method).toBe('GET')
    expect(getUrl).toContain('?query=SELECT')
    expect(Object.keys(get.headers)).toEqual(['Accept'])
    expect(post.method).toBe('POST')
    expect(postUrl).toBe(source.endpoint)
    expect(post.headers['Content-Type']).toBe('application/x-www-form-urlencoded')
  })
})
