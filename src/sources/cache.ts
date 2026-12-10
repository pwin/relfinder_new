import type { Rows } from '@/rdf/terms'

/**
 * Answers from remote endpoints, kept in memory for the session and in IndexedDB across
 * sessions.
 *
 * Two kinds of entry share one store. Path queries are keyed by endpoint, default graph and
 * the exact query text, since a reformatted query is a different question. Labels, types and
 * superclasses are keyed per resource (see `enrich` in search/engine.ts), so that they can be
 * reused whatever batch they arrived in.
 *
 * Every read and write is wrapped: IndexedDB is missing or refuses in private windows and some
 * embedded browsers, and the cache must never be the reason a search fails.
 */

const DB_NAME = 'relfinder-wasm'
const STORE = 'answers'
const MEMORY_LIMIT = 20000

export const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000

const memory = new Map<string, unknown>()
let dbPromise: Promise<IDBDatabase | undefined> | undefined
let enabled = true
let ttlMs = DEFAULT_TTL_MS

export function configureCache(options: { enabled: boolean; ttlMs?: number }): void {
  enabled = options.enabled
  if (options.ttlMs) ttlMs = options.ttlMs
}

export function cacheKey(endpoint: string, graph: string, query: string): string {
  return `Q|${endpoint}|${graph}|${query}`
}

function openDb(): Promise<IDBDatabase | undefined> {
  dbPromise ??= new Promise(resolve => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(undefined)
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(STORE)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(undefined)
      req.onblocked = () => resolve(undefined)
    } catch {
      resolve(undefined)
    }
  })
  return dbPromise
}

function remember(key: string, value: unknown): void {
  if (memory.size >= MEMORY_LIMIT) memory.delete(memory.keys().next().value!)
  memory.set(key, value)
}

/** Many keys in one IndexedDB transaction; the map holds only the keys that were found. */
export async function cacheGetMany(keys: string[]): Promise<Map<string, unknown>> {
  const found = new Map<string, unknown>()
  if (!enabled) return found
  const missing: string[] = []
  for (const key of keys) {
    if (memory.has(key)) {
      const v = memory.get(key)
      // Refresh its place in the eviction order.
      memory.delete(key)
      memory.set(key, v)
      found.set(key, v)
    } else missing.push(key)
  }
  if (!missing.length) return found
  const db = await openDb()
  if (!db) return found
  await new Promise<void>(resolve => {
    try {
      const store = db.transaction(STORE, 'readonly').objectStore(STORE)
      let left = missing.length
      const done = () => {
        left -= 1
        if (left === 0) resolve()
      }
      for (const key of missing) {
        const req = store.get(key)
        req.onsuccess = () => {
          const entry = req.result as { at: number; v: unknown } | undefined
          if (entry && Date.now() - entry.at < ttlMs) {
            remember(key, entry.v)
            found.set(key, entry.v)
          }
          done()
        }
        req.onerror = done
      }
    } catch {
      resolve()
    }
  })
  return found
}

export async function cachePutMany(entries: [string, unknown][]): Promise<void> {
  if (!enabled || !entries.length) return
  for (const [key, value] of entries) remember(key, value)
  const db = await openDb()
  if (!db) return
  try {
    const store = db.transaction(STORE, 'readwrite').objectStore(STORE)
    const at = Date.now()
    for (const [key, v] of entries) store.put({ at, v }, key)
  } catch {
    // Quota or a closed database: the memory copy is enough for this session.
  }
}

export async function cacheGet(key: string): Promise<Rows | undefined> {
  return (await cacheGetMany([key])).get(key) as Rows | undefined
}

export async function cachePut(key: string, rows: Rows): Promise<void> {
  return cachePutMany([[key, rows]])
}

export async function cacheClear(): Promise<void> {
  memory.clear()
  const db = await openDb()
  if (!db) return
  try {
    db.transaction(STORE, 'readwrite').objectStore(STORE).clear()
  } catch {
    // Nothing to do: the cache simply stays.
  }
}
